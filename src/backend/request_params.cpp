#include "minera/exact_filter_discovery_json.hpp"
#include "minera/request_params.hpp"
#include "minera/literal_controls_json.hpp"
#include "json_utf8.hpp"
#include "python_float_text.hpp"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <charconv>
#include <chrono>
#include <limits>
#include <climits>
#include <set>
#include <unordered_set>
#include <sstream>
#include <stdexcept>
#include <utility>

namespace minera {
namespace {

// [["A","B"],["C"]] as variants: each inner array is a JSON string array.
std::vector<std::vector<std::string>> parse_admitted_variants_json(std::string_view text) {
  const auto fail = [](const std::string& why) {
    return std::invalid_argument("admitted_variants_json: expected a JSON array of string arrays (" + why + ")");
  };
  const auto skip = [&](std::size_t at) {
    while (at < text.size() && (text[at] == ' ' || text[at] == '\t' || text[at] == '\r' || text[at] == '\n')) ++at;
    return at;
  };
  std::size_t at = skip(0);
  if (at >= text.size() || text[at] != '[') throw fail("no opening bracket");
  at = skip(at + 1);
  std::vector<std::vector<std::string>> variants;
  if (at < text.size() && text[at] == ']') {
    if (skip(at + 1) != text.size()) throw fail("text after the array");
    return variants;
  }
  while (true) {
    if (at >= text.size() || text[at] != '[') throw fail("a variant is not an array");
    // The inner array ends at the first ']' outside a string.
    std::size_t end = at + 1;
    bool in_string = false;
    for (; end < text.size(); ++end) {
      const char c = text[end];
      if (in_string) {
        if (c == '\\') ++end;
        else if (c == '"') in_string = false;
      } else if (c == '"') {
        in_string = true;
      } else if (c == ']') {
        break;
      }
    }
    if (end >= text.size()) throw fail("an unclosed variant");
    try {
      variants.push_back(parse_exact_ltl_values_json(text.substr(at, end - at + 1)));
    } catch (const std::exception& error) {
      throw fail(error.what());
    }
    at = skip(end + 1);
    if (at < text.size() && text[at] == ',') {at = skip(at + 1); continue;}
    if (at < text.size() && text[at] == ']') {
      if (skip(at + 1) != text.size()) throw fail("text after the array");
      return variants;
    }
    throw fail("expected , or ]");
  }
}

}  // namespace


namespace {

// Round IQ: aggregation names get_dfg_graph hands to pandas' or Polars'
// groupby as they are (the route answers each backend's own error for a
// name the other one knows).
bool is_table_aggregation_key(const std::string& value) {
  static const std::set<std::string> names = {
      "std", "var", "count", "size", "first", "last", "nunique", "n_unique",
      "prod", "product", "sem", "skew", "len", "null_count"};
  return names.contains(value);
}
// Structured request values. Python's JSON encoder also
// emits NaN/Infinity/-Infinity, which preserve the observed nonfinite values.
class HeuristicDecorationValueParser {
 public:
  explicit HeuristicDecorationValueParser(std::string_view text,
      std::string_view parameter = "heuristic_plusplus_decoration_value",
      bool alignment_costs = false, bool reject_duplicate_keys = false,
      bool unsigned_integer_numbers = false)
      : text_(text), parameter_(parameter), alignment_costs_(alignment_costs),
        reject_duplicate_keys_(reject_duplicate_keys),
        unsigned_integer_numbers_(unsigned_integer_numbers) {}

  HeuristicStructuredValue parse() {
    auto result = value(0);
    whitespace();
    if (position_ != text_.size()) fail("unexpected trailing data");
    return result;
  }

 private:
  [[noreturn]] void fail(std::string_view reason) const {
    throw std::invalid_argument(
        std::string(parameter_) + ": " + std::string(reason) +
        " at byte " + std::to_string(position_));
  }

  void whitespace() {
    while (position_ < text_.size() &&
           (text_[position_] == ' ' || text_[position_] == '\t' ||
            text_[position_] == '\r' || text_[position_] == '\n'))
      ++position_;
  }

  bool consume(std::string_view token) {
    if (text_.substr(position_, token.size()) != token) return false;
    position_ += token.size();
    return true;
  }

  bool digit() const {
    return position_ < text_.size() && text_[position_] >= '0' &&
           text_[position_] <= '9';
  }

  std::uint32_t unicode_unit() {
    if (text_.size() - position_ < 4) fail("incomplete Unicode escape");
    std::uint32_t result = 0;
    for (int i = 0; i < 4; ++i) {
      const char c = text_[position_++];
      unsigned hex;
      if (c >= '0' && c <= '9') hex = c - '0';
      else if (c >= 'a' && c <= 'f') hex = c - 'a' + 10;
      else if (c >= 'A' && c <= 'F') hex = c - 'A' + 10;
      else fail("invalid Unicode escape");
      result = (result << 4) | hex;
    }
    return result;
  }

  static void append_unicode(std::string& output, std::uint32_t codepoint) {
    if (codepoint < 0x80) output.push_back(static_cast<char>(codepoint));
    else if (codepoint < 0x800) {
      output.push_back(static_cast<char>(0xc0 | (codepoint >> 6)));
      output.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
    } else if (codepoint < 0x10000) {
      output.push_back(static_cast<char>(0xe0 | (codepoint >> 12)));
      output.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3f)));
      output.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
    } else {
      output.push_back(static_cast<char>(0xf0 | (codepoint >> 18)));
      output.push_back(static_cast<char>(0x80 | ((codepoint >> 12) & 0x3f)));
      output.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3f)));
      output.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
    }
  }

  std::string string() {
    if (!consume("\"")) fail("expected a JSON string");
    std::string result;
    while (position_ < text_.size()) {
      const unsigned char c = static_cast<unsigned char>(text_[position_++]);
      if (c == '"') return result;
      if (c < 0x20) fail("unescaped control character");
      if (c != '\\') {
        if (c < 0x80) result.push_back(static_cast<char>(c));
        else {
          const auto start = position_ - 1;
          const int following = c >= 0xc2 && c <= 0xdf ? 1 :
                                c >= 0xe0 && c <= 0xef ? 2 :
                                c >= 0xf0 && c <= 0xf4 ? 3 : 0;
          if (!following || text_.size() - position_ < following)
            fail("invalid UTF-8 string");
          std::uint32_t codepoint = c & (0x7f >> (following + 1));
          for (int i = 0; i < following; ++i) {
            const unsigned char next = static_cast<unsigned char>(text_[position_++]);
            if ((next & 0xc0) != 0x80) fail("invalid UTF-8 string");
            codepoint = (codepoint << 6) | (next & 0x3f);
          }
          const std::uint32_t minimum = following == 1 ? 0x80 : following == 2 ? 0x800 : 0x10000;
          if (codepoint < minimum || codepoint > 0x10ffff ||
              (codepoint >= 0xd800 && codepoint <= 0xdfff))
            fail("invalid UTF-8 string");
          result.append(text_.substr(start, following + 1));
        }
        continue;
      }
      if (position_ == text_.size()) fail("incomplete string escape");
      switch (text_[position_++]) {
        case '"': result.push_back('"'); break;
        case '\\': result.push_back('\\'); break;
        case '/': result.push_back('/'); break;
        case 'b': result.push_back('\b'); break;
        case 'f': result.push_back('\f'); break;
        case 'n': result.push_back('\n'); break;
        case 'r': result.push_back('\r'); break;
        case 't': result.push_back('\t'); break;
        case 'u': {
          auto codepoint = unicode_unit();
          if (codepoint >= 0xd800 && codepoint <= 0xdbff &&
              text_.substr(position_, 2) == "\\u") {
            const auto next_position = position_;
            position_ += 2;
            const auto low = unicode_unit();
            if (low >= 0xdc00 && low <= 0xdfff)
              codepoint = 0x10000 + ((codepoint - 0xd800) << 10) + low - 0xdc00;
            else position_ = next_position;
          }
          // Unpaired escaped surrogates use the native WTF-8 representation.
          append_unicode(result, codepoint);
          break;
        }
        default: fail("invalid string escape");
      }
    }
    fail("unterminated string");
  }

  HeuristicStructuredValue number() {
    const auto start = position_;
    consume("-");
    if (consume("0")) {
      if (digit()) fail("leading zero in JSON number");
    } else {
      if (!digit()) fail("expected a JSON value");
      while (digit()) ++position_;
    }
    bool floating = false;
    if (consume(".")) {
      floating = true;
      if (!digit()) fail("expected fraction digits");
      while (digit()) ++position_;
    }
    if (consume("e") || consume("E")) {
      floating = true;
      if (!consume("+")) consume("-");
      if (!digit()) fail("expected exponent digits");
      while (digit()) ++position_;
    }
    const auto token = text_.substr(start, position_ - start);
    if (unsigned_integer_numbers_ && (floating || token.front() == '-'))
      fail("expected unsigned integer marking entries");
    if (alignment_costs_) {
      // Reject a negative nonzero literal before floating-point underflow can
      // round it to -0.0. A zero mantissa remains valid regardless of exponent.
      const auto mantissa = token.substr(0, token.find_first_of("eE"));
      if (token.front() == '-' &&
          mantissa.find_first_of("123456789") != std::string_view::npos)
        fail("expected finite non-negative numeric costs");
    }
    // Alignment cost storage uses doubles, so integer spellings are subject
    // to that range rather than the structured value's int64/uint64 bounds.
    if (floating || alignment_costs_) {
      double parsed;
      const auto result = std::from_chars(token.data(), token.data() + token.size(), parsed);
      if (result.ec == std::errc::result_out_of_range) {
        // Preserve Python JSON's overflow to infinity and underflow to signed
        // zero without depending on the process's numeric locale.
        const auto exponent_at = token.find_first_of("eE");
        const auto mantissa = token.substr(0, exponent_at);
        const auto digits_start = token.front() == '-' ? 1u : 0u;
        const auto decimal_at = mantissa.find('.');
        const auto integer_digits = (decimal_at == std::string_view::npos ?
                                      mantissa.size() : decimal_at) - digits_start;
        std::int64_t digit_index = 0, significant = -1;
        for (std::size_t i = digits_start; i < mantissa.size(); ++i) {
          if (mantissa[i] == '.') continue;
          if (mantissa[i] != '0' && significant < 0) significant = digit_index;
          ++digit_index;
        }
        std::int64_t exponent = 0;
        if (exponent_at != std::string_view::npos) {
          std::size_t i = exponent_at + 1;
          const bool negative = token[i] == '-';
          if (negative || token[i] == '+') ++i;
          constexpr auto cap = std::int64_t{1} << 60;
          for (; i < token.size(); ++i) {
            const auto digit_value = token[i] - '0';
            exponent = exponent > (cap - digit_value) / 10 ? cap :
                       exponent * 10 + digit_value;
          }
          if (negative) exponent = -exponent;
        }
        const auto scale = exponent + static_cast<std::int64_t>(integer_digits) - significant - 1;
        parsed = significant >= 0 && scale >= 0 ?
                   std::numeric_limits<double>::infinity() : 0.0;
        if (token.front() == '-') parsed = -parsed;
        return HeuristicStructuredValue{parsed};
      }
      if (result.ec != std::errc{} || result.ptr != token.data() + token.size())
        fail("number is outside the native double range");
      return HeuristicStructuredValue{parsed};
    }
    std::int64_t signed_value;
    const auto signed_result = std::from_chars(token.data(), token.data() + token.size(), signed_value);
    if (signed_result.ec == std::errc{}) return HeuristicStructuredValue{signed_value};
    std::uint64_t unsigned_value;
    const auto unsigned_result = std::from_chars(token.data(), token.data() + token.size(), unsigned_value);
    if (unsigned_result.ec == std::errc{}) return HeuristicStructuredValue{unsigned_value};
    fail("integer is outside the native int64/uint64 range");
  }

  HeuristicStructuredValue value(std::size_t depth) {
    whitespace();
    if (depth > 256) fail("JSON nesting exceeds 256 levels");
    if (position_ == text_.size()) fail("expected a JSON value");
    if (text_[position_] == '"') return HeuristicStructuredValue{string()};
    if (consume("null")) return HeuristicStructuredValue{nullptr};
    if (consume("true")) return HeuristicStructuredValue{true};
    if (consume("false")) return HeuristicStructuredValue{false};
    if (consume("NaN")) return HeuristicStructuredValue{std::numeric_limits<double>::quiet_NaN()};
    if (consume("Infinity")) return HeuristicStructuredValue{std::numeric_limits<double>::infinity()};
    if (consume("-Infinity")) return HeuristicStructuredValue{-std::numeric_limits<double>::infinity()};
    if (consume("[")) {
      HeuristicStructuredValue::Array result;
      whitespace();
      if (consume("]")) return HeuristicStructuredValue{std::move(result)};
      do {
        result.push_back(value(depth + 1));
        whitespace();
        if (consume("]")) return HeuristicStructuredValue{std::move(result)};
        if (!consume(",")) fail("expected comma or closing bracket");
      } while (true);
    }
    if (consume("{")) {
      HeuristicStructuredValue::Object result;
      whitespace();
      if (consume("}")) return HeuristicStructuredValue{std::move(result)};
      do {
        whitespace();
        const auto key = string();
        whitespace();
        if (!consume(":")) fail("expected colon after object key");
        if ((alignment_costs_ || reject_duplicate_keys_) && result.contains(key))
          fail(alignment_costs_ ? "duplicate cost label" : "duplicate object key");
        result.insert_or_assign(key, value(depth + 1));
        whitespace();
        if (consume("}")) return HeuristicStructuredValue{std::move(result)};
        if (!consume(",")) fail("expected comma or closing brace");
      } while (true);
    }
    return number();
  }

  std::string_view text_;
  std::string_view parameter_;
  bool alignment_costs_ = false;
  bool reject_duplicate_keys_ = false;
  bool unsigned_integer_numbers_ = false;
  std::size_t position_ = 0;
};

double parse_alignment_cost_value(const HeuristicStructuredValue& value,
                                  std::string_view name) {
  double result;
  if (const auto* number = std::get_if<double>(&value.value))
    result = *number;
  else if (const auto* number = std::get_if<std::int64_t>(&value.value))
    result = static_cast<double>(*number);
  else if (const auto* number = std::get_if<std::uint64_t>(&value.value))
    result = static_cast<double>(*number);
  else
    throw std::invalid_argument(std::string(name) +
                                ": expected finite non-negative numeric costs");
  if (!std::isfinite(result) || result < 0.0)
    throw std::invalid_argument(std::string(name) +
                                ": expected finite non-negative numeric costs");
  return result;
}

std::unordered_map<std::string, double> parse_alignment_cost_map(
    std::string_view text, std::string_view name) {
  const auto value = HeuristicDecorationValueParser(text, name, true).parse();
  const auto* object = std::get_if<HeuristicStructuredValue::Object>(&value.value);
  if (!object)
    throw std::invalid_argument(std::string(name) +
                                ": expected a JSON object of numeric costs");
  std::unordered_map<std::string, double> result;
  result.reserve(object->size());
  for (const auto& [label, cost] : *object)
    result.emplace(label, parse_alignment_cost_value(cost, name));
  return result;
}

std::vector<double> parse_alignment_cost_array(std::string_view text,
                                               std::string_view name) {
  const auto value = HeuristicDecorationValueParser(text, name, true).parse();
  const auto* array = std::get_if<HeuristicStructuredValue::Array>(&value.value);
  if (!array)
    throw std::invalid_argument(std::string(name) +
                                ": expected a JSON array of numeric costs");
  std::vector<double> result;
  result.reserve(array->size());
  for (const auto& cost : *array)
    result.push_back(parse_alignment_cost_value(cost, name));
  return result;
}

std::vector<std::size_t> parse_size_marking_json(std::string_view text,
                                              std::string_view name) {
  const auto value = HeuristicDecorationValueParser(text, name, false, true, true).parse();
  const auto* array = std::get_if<HeuristicStructuredValue::Array>(&value.value);
  if (!array)
    throw std::invalid_argument(std::string(name) +
                                ": expected a JSON array of unsigned integer marking entries");
  std::vector<std::size_t> result;
  result.reserve(array->size());
  for (const auto& item : *array) {
    std::uint64_t tokens;
    if (const auto* number = std::get_if<std::uint64_t>(&item.value))
      tokens = *number;
    else if (const auto* number = std::get_if<std::int64_t>(&item.value);
             number && *number >= 0)
      tokens = static_cast<std::uint64_t>(*number);
    else
      throw std::invalid_argument(std::string(name) +
                                  ": expected unsigned integer marking entries");
    if (tokens > std::numeric_limits<std::size_t>::max())
      throw std::invalid_argument(std::string(name) + ": marking entry is out of range");
    result.push_back(static_cast<std::size_t>(tokens));
  }
  return result;
}

EventAttribute hidden_cache_value(const HeuristicStructuredValue& value,
                                 std::string key = {}) {
  EventAttribute result{std::move(key), ""};
  std::visit([&](const auto& cell) {
    using T = std::decay_t<decltype(cell)>;
    if constexpr (std::is_same_v<T, std::nullptr_t>) {
      result.is_null = true;
    } else if constexpr (std::is_same_v<T, std::string>) {
      result.value = cell;
    } else if constexpr (std::is_same_v<T, bool>) {
      result.kind = AttributeKind::kBoolean;
      result.value = cell ? "true" : "false";
      result.typed_value = cell;
    } else if constexpr (std::is_integral_v<T>) {
      result.kind = AttributeKind::kInt;
      result.value = std::to_string(cell);
      result.typed_value = cell;
    } else if constexpr (std::is_same_v<T, double>) {
      result.kind = AttributeKind::kFloat;
      result.typed_value = cell;
      std::ostringstream text;
      text.precision(std::numeric_limits<double>::max_digits10);
      text << cell;
      result.value = text.str();
    } else if constexpr (std::is_same_v<T, HeuristicStructuredValue::Array>) {
      result.container = AttributeContainerKind::kList;
      for (std::size_t i = 0; i < cell.size(); ++i)
        result.children.push_back(hidden_cache_value(cell[i], std::to_string(i)));
    } else {
      result.container = AttributeContainerKind::kContainer;
      for (const auto& [name, child] : cell)
        result.children.push_back(hidden_cache_value(child, name));
    }
  }, value.value);
  return result;
}

TokenReplayHiddenPathCache parse_hidden_path_cache(std::string_view text) {
  constexpr std::string_view parameter = "token_replay_places_shortest_path_by_hidden";
  const auto value = HeuristicDecorationValueParser(text, parameter).parse();
  const auto* object = std::get_if<HeuristicStructuredValue::Object>(&value.value);
  if (!object) return hidden_cache_value(value);
  TokenReplayNamedHiddenPathMatrix matrix;
  for (const auto& [source, row_value] : *object) {
    const auto* row = std::get_if<HeuristicStructuredValue::Object>(&row_value.value);
    if (!row) throw std::invalid_argument(std::string(parameter) + ": expected a place-to-place path object");
    auto& destination = matrix[source];
    for (const auto& [target, path_value] : *row) {
      const auto* path = std::get_if<HeuristicStructuredValue::Array>(&path_value.value);
      if (!path) throw std::invalid_argument(std::string(parameter) + ": expected an array of transition IDs");
      auto& transitions = destination[target];
      for (const auto& transition_value : *path) {
        const auto* transition = std::get_if<std::string>(&transition_value.value);
        if (!transition) throw std::invalid_argument(std::string(parameter) + ": expected a string transition ID");
        transitions.push_back(*transition);
      }
    }
  }
  return matrix;
}

std::size_t parse_nonnegative_size(std::string_view value, std::string_view name) {
  if (value.empty()) throw std::invalid_argument(std::string(name) + ": expected a non-negative integer");
  std::size_t parsed = 0;
  const auto result = std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (result.ec != std::errc{} || result.ptr != value.data() + value.size())
    throw std::invalid_argument(std::string(name) + ": expected a non-negative integer, got '" + std::string(value) + "'");
  return parsed;
}

// (Still inside this file's anonymous namespace: the public accessors are
// defined at the end, in namespace minera.)
std::atomic<std::size_t> g_xes_decompressed_ceiling{kDefaultXesDecompressedCeiling};

std::size_t parse_positive_size(std::string_view value, std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a positive integer");
  std::size_t parsed = 0;
  const auto result = std::from_chars(value.data(), value.data() + value.size(),
                                      parsed);
  if (result.ec != std::errc{} || result.ptr != value.data() + value.size() ||
      parsed == 0) {
    throw std::invalid_argument(std::string(name) +
                                ": expected a positive integer, got '" +
                                std::string(value) + "'");
  }
  return parsed;
}

double parse_finite_double(std::string_view value, std::string_view name) {
  std::string owned(value);
  char* end = nullptr;
  errno = 0;
  const double parsed = std::strtod(owned.c_str(), &end);
  // Underflow (ERANGE with a subnormal or zero result) is a finite value, as
  // Python's float() reads it; overflow is caught as non-finite.
  if (end == owned.c_str() || end != owned.c_str() + owned.size() ||
      !std::isfinite(parsed)) {
    throw std::invalid_argument(std::string(name) +
                                ": expected a finite number, got '" +
                                owned + "'");
  }
  return parsed;
}

// A finite number in Python's float() syntax (no hexadecimal; surrounding
// whitespace and digit underscores as float() takes them), for the controls
// the reference reads with float().
double parse_python_finite_float(std::string_view value, std::string_view name) {
  const std::string owned(value);
  const auto parsed = minera::detail::parse_python_float_text(owned);
  if (!parsed || !std::isfinite(*parsed))
    throw std::invalid_argument(std::string(name) + ": expected a finite number, got '" + owned + "'");
  return *parsed;
}

double parse_ieee_double(std::string_view value, std::string_view name) {
  std::string owned(value);
  char* end = nullptr;
  errno = 0;
  const double parsed = std::strtod(owned.c_str(), &end);
  if (end == owned.c_str() || end != owned.c_str() + owned.size() ||
      (errno == ERANGE && std::isinf(parsed))) {
    throw std::invalid_argument(std::string(name) + ": expected a number, got '" +
                                owned + "'");
  }
  return parsed;
}

double parse_temporal_zeta(std::string_view value, std::string_view name) {
  std::string owned(value);
  char* end = nullptr;
  errno = 0;
  const double parsed = std::strtod(owned.c_str(), &end);
  if (end == owned.c_str() || end != owned.c_str() + owned.size() ||
      (errno == ERANGE && std::isinf(parsed)) || std::isnan(parsed)) {
    throw std::invalid_argument(std::string(name) +
                                ": expected a number other than NaN, got '" +
                                owned + "'");
  }
  return parsed;
}

bool parse_boolean(std::string_view value, std::string_view name) {
  if (value == "true" || value == "1") return true;
  if (value == "false" || value == "0") return false;
  throw std::invalid_argument(std::string(name) +
                              ": expected true, false, 1, or 0, got '" +
                              std::string(value) + "'");
}

std::string trim_text(std::string_view value) {
  const auto first = value.find_first_not_of(" \t\r\n");
  if (first == std::string_view::npos) return {};
  const auto last = value.find_last_not_of(" \t\r\n");
  return std::string(value.substr(first, last - first + 1));
}

// Attribute names are literal keys: " code " and "code" are different
// fields, so only a blank name is rejected (as empty) and nothing is trimmed.
std::string selector_name(std::string_view value) {
  if (value.find_first_not_of(" \t\r\n") == std::string_view::npos) return {};
  return std::string(value);
}

std::vector<std::string> parse_strict_csv(std::string_view value,
                                          std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) + ": expected a non-empty list");
  std::vector<std::string> result;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i != value.size() && value[i] != ',') continue;
    auto token = value.substr(start, i - start);
    const auto first = token.find_first_not_of(" \t\r\n");
    if (first == std::string_view::npos)
      throw std::invalid_argument(std::string(name) + ": values must not be empty");
    const auto last = token.find_last_not_of(" \t\r\n");
    result.emplace_back(token.substr(first, last - first + 1));
    start = i + 1;
  }
  return result;
}

std::vector<std::pair<std::string, std::string>> parse_ilp_causal_relation(
    std::string_view value, std::string_view name) {
  const auto items = parse_strict_csv(value, name);
  std::vector<std::pair<std::string, std::string>> result;
  result.reserve(items.size());
  for (const auto& item : items) {
    const auto separator = item.find("=>");
    if (separator == std::string::npos || separator == 0 ||
        separator + 2 == item.size() ||
        item.find("=>", separator + 2) != std::string::npos) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected A=>B causal edges");
    }
    const auto left = item.substr(0, separator);
    const auto right = item.substr(separator + 2);
    if (left.empty() || right.empty())
      throw std::invalid_argument(std::string(name) +
                                  ": causal edge labels must not be empty");
    result.emplace_back(left, right);
  }
  std::sort(result.begin(), result.end());
  result.erase(std::unique(result.begin(), result.end()), result.end());
  return result;
}

LtlFilterVariant parse_ltl_variant(std::string_view value) {
  if (value == "eventually_follows" || value == "eventually-follows")
    return LtlFilterVariant::kEventuallyFollows;
  if (value == "a_next_b_next_c" || value == "a-next-b-next-c")
    return LtlFilterVariant::kANextBNextC;
  if (value == "four_eyes" || value == "four_eyes_principle" ||
      value == "four-eyes" || value == "four-eyes-principle")
    return LtlFilterVariant::kFourEyes;
  if (value == "attr_value_different_persons" ||
      value == "attribute_value_different_persons" ||
      value == "attr-value-different-persons")
    return LtlFilterVariant::kAttributeValueDifferentPersons;
  throw std::invalid_argument(
      "ltl_variant: expected eventually_follows, a_next_b_next_c, four_eyes_principle, or attr_value_different_persons, got '" +
      std::string(value) + "'");
}

std::vector<std::pair<double, double>> parse_ltl_boundaries(
    std::string_view value, std::string_view name) {
  const auto items = parse_strict_csv(value, name);
  std::vector<std::pair<double, double>> result;
  result.reserve(items.size());
  for (const auto& item : items) {
    const auto sep = item.find(':');
    if (sep == std::string::npos || item.find(':', sep + 1) != std::string::npos ||
        sep == 0 || sep + 1 == item.size())
      throw std::invalid_argument(std::string(name) + ": expected min:max pairs");
    const double lower = parse_finite_double(item.substr(0, sep), name);
    const double upper = parse_finite_double(item.substr(sep + 1), name);
    if (lower > upper)
      throw std::invalid_argument(std::string(name) + ": bounds must be ordered");
    result.emplace_back(lower, upper);
  }
  return result;
}

std::map<std::string, double> parse_cost_map(std::string_view value,
                                             std::string_view name) {
  if (value.empty()) throw std::invalid_argument(std::string(name) + ": expected a value");
  std::map<std::string, double> result;
  std::vector<std::string> items;
  std::size_t begin = 0;
  bool escaped = false;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i < value.size() && escaped) {
      escaped = false;
      continue;
    }
    if (i < value.size() && value[i] == '\\') {
      escaped = true;
      continue;
    }
    if (i == value.size() || value[i] == ',') {
      auto item = std::string(value.substr(begin, i - begin));
      const auto first = item.find_first_not_of(' '), last = item.find_last_not_of(' ');
      if (first != std::string::npos) items.push_back(item.substr(first, last - first + 1));
      begin = i + 1;
    }
  }
  if (escaped)
    throw std::invalid_argument(std::string(name) + ": dangling escape");
  for (const auto& item : items) {
    std::size_t sep = std::string::npos;
    escaped = false;
    for (std::size_t i = 0; i < item.size(); ++i) {
      if (escaped) {
        escaped = false;
      } else if (item[i] == '\\') {
        escaped = true;
      } else if (item[i] == '=' || item[i] == ':') {
        sep = i;
        break;
      }
    }
    if (sep == std::string::npos || sep == 0 || sep + 1 >= item.size())
      throw std::invalid_argument(std::string(name) + ": expected activity=value pairs");
    std::string activity;
    activity.reserve(sep);
    for (std::size_t i = 0; i < sep; ++i) {
      if (item[i] != '\\') {
        activity.push_back(item[i]);
        continue;
      }
      if (++i >= sep || (item[i] != '\\' && item[i] != ',' &&
                         item[i] != '=' && item[i] != ':' &&
                         item[i] != 's' && item[i] != 't' &&
                         item[i] != 'n' && item[i] != 'r'))
        throw std::invalid_argument(std::string(name) + ": invalid escape");
      switch (item[i]) {
        case 's': activity.push_back(' '); break;
        case 't': activity.push_back('\t'); break;
        case 'n': activity.push_back('\n'); break;
        case 'r': activity.push_back('\r'); break;
        default: activity.push_back(item[i]); break;
      }
    }
    if (activity == ">>" || activity.empty())
      throw std::invalid_argument(std::string(name) + ": activity must not be a gap");
    const double cost = parse_finite_double(std::string_view(item).substr(sep + 1), name);
    if (cost < 0.0) throw std::invalid_argument(std::string(name) + ": costs must be non-negative");
    result[activity] = cost;
  }
  if (result.empty()) throw std::invalid_argument(std::string(name) + ": expected a non-empty map");
  return result;
}

std::uint64_t parse_positive_u64(std::string_view value, std::string_view name) {
  if (value.empty()) throw std::invalid_argument(std::string(name) + ": expected a positive integer");
  std::uint64_t parsed = 0;
  const auto r = std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (r.ec != std::errc{} || r.ptr != value.data() + value.size() || parsed == 0)
    throw std::invalid_argument(std::string(name) + ": expected a positive integer");
  return parsed;
}

std::uint64_t parse_nonnegative_u64(std::string_view value,
                                    std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) + ": expected a non-negative integer");
  std::uint64_t parsed = 0;
  const auto r = std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (r.ec != std::errc{} || r.ptr != value.data() + value.size())
    throw std::invalid_argument(std::string(name) + ": expected a non-negative integer");
  return parsed;
}

int parse_signed_int(std::string_view value, std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a signed integer");
  int parsed = 0;
  const auto r = std::from_chars(value.data(), value.data() + value.size(),
                                 parsed);
  if (r.ec != std::errc{} || r.ptr != value.data() + value.size())
    throw std::invalid_argument(std::string(name) +
                                ": expected a signed integer, got '" +
                                std::string(value) + "'");
  return parsed;
}

std::int64_t parse_transition_window(std::string_view value) {
  std::int64_t parsed = 0;
  const auto result = std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (value.empty() || result.ec != std::errc{} || result.ptr != value.data() + value.size())
    throw std::invalid_argument("transition_window: expected a signed integer, got '" + std::string(value) + "'");
  return parsed;
}

std::vector<std::size_t> parse_marking(std::string_view value,
                                       std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) + ": expected a non-empty marking");
  std::vector<std::size_t> result;
  std::size_t begin = 0;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i != value.size() && value[i] != ',') continue;
    auto token = value.substr(begin, i - begin);
    const auto first = token.find_first_not_of(" \t\r\n");
    if (first == std::string_view::npos)
      throw std::invalid_argument(std::string(name) + ": expected non-negative marking entries");
    const auto last = token.find_last_not_of(" \t\r\n");
    token = token.substr(first, last - first + 1);
    result.push_back(parse_nonnegative_size(token, name));
    begin = i + 1;
  }
  if (result.empty())
    throw std::invalid_argument(std::string(name) + ": expected a non-empty marking");
  return result;
}

std::vector<std::uint64_t> parse_uint64_marking(std::string_view value,
                                                std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a non-empty marking");
  std::vector<std::uint64_t> result;
  std::size_t begin = 0;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i != value.size() && value[i] != ',') continue;
    auto token = value.substr(begin, i - begin);
    const auto first = token.find_first_not_of(" \t\r\n");
    if (first == std::string_view::npos)
      throw std::invalid_argument(std::string(name) +
                                  ": expected non-negative marking entries");
    const auto last = token.find_last_not_of(" \t\r\n");
    token = token.substr(first, last - first + 1);
    std::uint64_t parsed = 0;
    const auto conversion = std::from_chars(
        token.data(), token.data() + token.size(), parsed);
    if (conversion.ec != std::errc{} ||
        conversion.ptr != token.data() + token.size()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected non-negative uint64 entries");
    }
    result.push_back(parsed);
    begin = i + 1;
  }
  if (result.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a non-empty marking");
  return result;
}

Marking parse_signed_marking(std::string_view value, std::string_view name) {
  const auto parsed = parse_marking(value, name);
  Marking result;
  result.reserve(parsed.size());
  for (const auto tokens : parsed) {
    if (tokens > static_cast<std::uint64_t>(
                     std::numeric_limits<std::int64_t>::max()))
      throw std::invalid_argument(std::string(name) +
                                  ": value exceeds signed marking range");
    result.push_back(static_cast<std::int64_t>(tokens));
  }
  return result;
}

std::vector<std::uint32_t> parse_uint32_marking(std::string_view value,
                                                std::string_view name) {
  const auto parsed = parse_marking(value, name);
  std::vector<std::uint32_t> result;
  result.reserve(parsed.size());
  for (const auto entry : parsed) {
    if (entry > std::numeric_limits<std::uint32_t>::max())
      throw std::invalid_argument(std::string(name) +
                                  ": marking entry is out of range");
    result.push_back(static_cast<std::uint32_t>(entry));
  }
  return result;
}

std::vector<int> parse_int_marking(std::string_view value,
                                   std::string_view name) {
  if (value.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a non-empty marking");
  std::vector<int> result;
  std::size_t begin = 0;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i != value.size() && value[i] != ',') continue;
    auto token = value.substr(begin, i - begin);
    const auto first = token.find_first_not_of(" \t\r\n");
    if (first == std::string_view::npos)
      throw std::invalid_argument(std::string(name) +
                                  ": expected non-negative marking entries");
    const auto last = token.find_last_not_of(" \t\r\n");
    token = token.substr(first, last - first + 1);
    const auto parsed = parse_nonnegative_size(token, name);
    if (parsed > static_cast<std::size_t>(INT_MAX))
      throw std::invalid_argument(std::string(name) +
                                  ": marking entry is out of range");
    result.push_back(static_cast<int>(parsed));
    begin = i + 1;
  }
  if (result.empty())
    throw std::invalid_argument(std::string(name) +
                                ": expected a non-empty marking");
  return result;
}

template <typename Map>
void parse_activity_cost_field(const FieldLookup& field,
                               const FieldPresence& present,
                               std::string_view name, Map& destination) {
  const bool supplied = present ? present(name) : !field(name).empty();
  if (!supplied) return;
  const auto value = field(name);
  const auto parsed = parse_cost_map(value, name);
  destination.clear();
  destination.insert(parsed.begin(), parsed.end());
}
}

bool ends_with_ci(std::string_view value, std::string_view suffix) {
  if (value.size() < suffix.size()) return false;
  const auto tail = value.substr(value.size() - suffix.size());
  return std::equal(tail.begin(), tail.end(), suffix.begin(), [](char a, char b) {
    return std::tolower(static_cast<unsigned char>(a)) == b;
  });
}

bool looks_like_xes(std::string_view filename, std::string_view content) {
  if (ends_with_ci(filename, ".xes") || ends_with_ci(filename, ".xes.gz"))
    return true;
  if (content.size() >= 2 &&
      static_cast<unsigned char>(content[0]) == 0x1f &&
      static_cast<unsigned char>(content[1]) == 0x8b)
    return true;
  std::size_t i = 0;
  if (content.size() >= 3 && static_cast<unsigned char>(content[0]) == 0xEF &&
      static_cast<unsigned char>(content[1]) == 0xBB &&
      static_cast<unsigned char>(content[2]) == 0xBF) {
    i = 3;
  }
  while (i < content.size() &&
         std::isspace(static_cast<unsigned char>(content[i]))) {
    ++i;
  }
  const auto rest = content.substr(i);
  return rest.rfind("<?xml", 0) == 0 || rest.rfind("<log", 0) == 0;
}

std::vector<std::string> split_csv(std::string_view value) {
  std::vector<std::string> parts;
  const auto flush = [&](std::string_view token) {
    const auto begin = token.find_first_not_of(' ');
    if (begin == std::string_view::npos) return;  // all spaces: an empty part
    const auto end = token.find_last_not_of(' ');
    parts.emplace_back(token.substr(begin, end - begin + 1));
  };
  std::size_t start = 0;
  for (std::size_t i = 0; i <= value.size(); ++i) {
    if (i == value.size() || value[i] == ',') {
      flush(value.substr(start, i - start));
      start = i + 1;
    }
  }
  return parts;
}

// Target classes use a small escaped-list grammar so activity names may
// contain commas: `\\,` is a comma and `\\\\` is a backslash.
std::vector<std::string> split_target_activities(std::string_view value) {
  if (value.empty()) return {};
  std::vector<std::string> parts;
  std::string current;
  bool escaped = false;
  const auto flush = [&]() {
    const auto begin = current.find_first_not_of(" \t\r\n");
    if (begin != std::string::npos) {
      const auto end = current.find_last_not_of(" \t\r\n");
      parts.push_back(current.substr(begin, end - begin + 1));
    }
    current.clear();
  };
  for (const char ch : value) {
    if (escaped) {
      if (ch != ',' && ch != '\\')
        throw std::invalid_argument(
            "target_activities: invalid escape (use \\, or \\\\)");
      current.push_back(ch);
      escaped = false;
    } else if (ch == '\\') {
      escaped = true;
    } else if (ch == ',') {
      flush();
    } else {
      current.push_back(ch);
    }
  }
  if (escaped)
    throw std::invalid_argument("target_activities: dangling escape");
  flush();
  return parts;
}

std::map<std::string, double> parse_activity_costs(std::string_view value,
                                                   std::string_view name) {
  return parse_cost_map(value, name);
}

std::vector<BusinessHourSlot> parse_business_hour_slots(
    std::string_view value, std::string_view name) {
  std::vector<BusinessHourSlot> slots;
  for (const auto& part : split_csv(value)) {
    auto separator = part.find(':');
    if (separator == std::string::npos) separator = part.find('-');
    if (separator == std::string::npos || separator == 0 ||
        separator + 1 == part.size()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected start-end second pairs");
    }
    const double start =
        parse_finite_double(std::string_view(part).substr(0, separator), name);
    const double end = parse_finite_double(
        std::string_view(part).substr(separator + 1), name);
    if (start < 0.0 || start >= end || end > 604800.0) {
      throw std::invalid_argument(
          std::string(name) +
          ": slots must satisfy 0 <= start < end <= 604800");
    }
    slots.push_back({start, end});
  }
  return slots;
}

// Round LM-C128: "32400-61200,118800-147600 except 2025-12-25,2025-12-26":
// the slots of a filter's working time and the days off within them, which are
// taken off `value` and given as days since 1970-01-01, in order.
std::vector<std::int64_t> take_days_off(std::string& value, std::string_view name) {
  constexpr std::string_view kExcept = " except ";
  std::vector<std::int64_t> days;
  const auto at = value.find(kExcept);
  if (at == std::string::npos) return days;
  for (const auto& day : split_csv(std::string_view(value).substr(at + kExcept.size()))) {
    int year = 0;
    unsigned month = 0, date = 0;
    const auto number = [&](std::size_t from, std::size_t length, auto& into) {
      const char* end = day.data() + from + length;
      const auto read = std::from_chars(day.data() + from, end, into);
      return read.ec == std::errc{} && read.ptr == end;
    };
    const bool shaped = day.size() == 10 && day[0] != '-' && day[4] == '-' && day[7] == '-' &&
                        number(0, 4, year) && number(5, 2, month) && number(8, 2, date);
    const std::chrono::year_month_day read{std::chrono::year{year}, std::chrono::month{month},
                                           std::chrono::day{date}};
    if (!shaped || !read.ok())
      throw std::invalid_argument(std::string(name) + ": days off must be dates like 2025-12-25, got '" + day + "'");
    days.push_back(std::chrono::sys_days{read}.time_since_epoch().count());
  }
  std::sort(days.begin(), days.end());
  days.erase(std::unique(days.begin(), days.end()), days.end());
  value.resize(at);
  return days;
}

// A moment of a case, as [what, name].
CaseMoment read_case_moment(const std::string& what, const std::string& name, const std::string& field) {
  CaseMoment read;
  if (what == "column") read.kind = CaseMoment::Kind::column;
  else if (what == "step") read.kind = CaseMoment::Kind::step;
  else if (what == "start") read.kind = CaseMoment::Kind::start;
  else if (what == "end") read.kind = CaseMoment::Kind::end;
  else if (what == "date") read.kind = CaseMoment::Kind::date;
  // Round LM-C239: of a column of steps.
  else if (what == "before") read.kind = CaseMoment::Kind::before;
  else if (what == "after") read.kind = CaseMoment::Kind::after;
  else if (what == "opening") read.kind = CaseMoment::Kind::opening;
  else if (what == "closing") read.kind = CaseMoment::Kind::closing;
  else throw std::invalid_argument(field + ": a moment is a column, step, start, end or date, of a step also before, after, opening or closing");
  read.name = name;
  return read;
}

// The rows of case_conditions_json (see parse_mine_params), or those of one
// value of own_columns_json (`of_steps`: of a column of steps, whose conditions
// can be about the steps beside one).
std::vector<std::vector<CaseCondition>> read_case_condition_rows(const std::vector<std::vector<std::string>>& rows,
                                                                 const char* kName, bool of_steps = false) {
  const auto refuse = [&](const std::string& why) { return std::invalid_argument(std::string(kName) + ": " + why); };
  using Kind = CaseCondition::Kind;
  std::vector<std::vector<CaseCondition>> groups;
  std::string group;
  for (const auto& row : rows) {
    // Whether a step is "repeated" is all there is to ask.
    if (row.size() < (row.size() > 2 && row[2] == "repeated" ? 3u : 4u) || (row[1] != "is" && row[1] != "not"))
      throw refuse("a condition is [group, \"is\" or \"not\", kind, ...]");
    const auto& kind = row[2];
    const auto at = [&](std::size_t index) { return index < row.size() ? row[index] : std::string(); };
    const auto most = [&](std::size_t size) {
      if (row.size() > size) throw refuse("too many entries for \"" + kind + "\"");
    };
    const auto bound = [&](std::size_t index) -> std::optional<double> {
      const auto written = trim_text(at(index));
      if (written.empty()) return std::nullopt;
      return parse_finite_double(written, kName);
    };
    const auto slots = [&](std::size_t index, CaseCondition& condition) {
      auto written = trim_text(at(index));
      if (written.empty()) return;
      condition.working_days_off = take_days_off(written, kName);
      for (const auto& slot : parse_business_hour_slots(written, kName))
        condition.working_slots.emplace_back(slot.start_seconds, slot.end_seconds);
    };
    CaseCondition condition;
    condition.negated = row[1] == "not";
    if (kind == "step") {
      most(6);
      condition.kind = Kind::step;
      condition.step = at(3);
      condition.min = bound(4);
      condition.max = bound(5);
    } else if (kind == "value" || kind == "text" || kind == "blank") {
      condition.kind = kind == "value" ? Kind::value : kind == "text" ? Kind::text : Kind::blank;
      if (kind != "value") most(kind == "text" ? 6 : 5);
      condition.key = at(3);
      condition.step = at(4);
      if (row.size() > 5) condition.values.assign(row.begin() + 5, row.end());
    } else if (kind == "number") {
      most(8);
      condition.kind = Kind::number;
      condition.key = at(3);
      condition.step = at(4);
      condition.min = bound(5);
      condition.max = bound(6);
      if (!at(7).empty() && at(7) != "sum") throw refuse("the numbers of a case are read one by one, or as their \"sum\"");
      condition.added_up = at(7) == "sum";
    } else if (kind == "duration") {
      most(8);
      condition.kind = Kind::duration;
      condition.min = bound(3);
      condition.max = bound(4);
      slots(5, condition);
      condition.key = at(6);
      condition.start_day_first = at(7) == "true";
    } else if (kind == "span") {
      most(8);
      condition.kind = Kind::span;
      condition.step = at(3);
      condition.other = at(4);
      condition.min = bound(5);
      condition.max = bound(6);
      slots(7, condition);
    } else if (kind == "first" || kind == "last") {
      condition.kind = kind == "first" ? Kind::first : Kind::last;
      condition.values.assign(row.begin() + 3, row.end());
    } else if (kind == "follows") {
      most(6);
      condition.kind = Kind::follows;
      condition.step = at(3);
      condition.other = at(4);
      if (at(5) != "directly" && at(5) != "later") throw refuse("\"follows\" takes directly or later");
      condition.directly = at(5) == "directly";
    } else if (kind == "gap") {
      most(9);
      condition.kind = Kind::gap;
      const auto moment = [&](std::size_t index) { return read_case_moment(at(index), at(index + 1), kName); };
      condition.moment = moment(3);
      condition.against = moment(5);
      condition.min = bound(7);
      condition.max = bound(8);
    } else if (kind == "difference" || kind == "same" || kind == "differ") {
      condition.kind = kind == "difference" ? Kind::difference : kind == "same" ? Kind::same : Kind::differ;
      most(kind == "difference" ? 9 : 7);
      condition.key = at(3);
      condition.step = at(4);
      condition.other_key = at(5);
      condition.other = at(6);
      condition.min = bound(7);
      condition.max = bound(8);
    } else if (kind == "distinct") {
      most(7);
      condition.kind = Kind::distinct;
      condition.key = at(3);
      condition.step = at(4);
      condition.min = bound(5);
      condition.max = bound(6);
    } else if (kind == "phase") {
      // Its own steps, how many of them the row says, then those of the other phases.
      using Measure = CaseCondition::PhaseMeasure;
      condition.kind = Kind::phase;
      if (at(3) != "visits" && at(3) != "time" && at(3) != "last") throw refuse("\"phase\" takes visits, time or last");
      condition.phase_measure = at(3) == "visits" ? Measure::visits : at(3) == "time" ? Measure::time : Measure::last;
      condition.min = bound(4);
      condition.max = bound(5);
      slots(6, condition);
      condition.key = at(7);
      condition.start_day_first = at(8) == "true";
      const auto own = bound(9);
      constexpr std::size_t kFirst = 10;
      if (!own || *own < 1 || *own != std::floor(*own) || row.size() < kFirst ||
          *own > static_cast<double>(row.size() - kFirst))
        throw refuse("\"phase\" needs the number of its steps, and the steps");
      const auto rest = row.begin() + static_cast<std::ptrdiff_t>(kFirst) + static_cast<std::ptrdiff_t>(*own);
      condition.values.assign(row.begin() + static_cast<std::ptrdiff_t>(kFirst), rest);
      condition.elsewhere.assign(rest, row.end());
    } else if (kind == "beside" || kind == "alike" || kind == "unlike") {
      condition.kind = kind == "beside" ? Kind::beside : kind == "alike" ? Kind::alike : Kind::unlike;
      const std::size_t side = kind == "beside" ? 3 : 4;
      if (at(side) != "before" && at(side) != "after") throw refuse("\"" + kind + "\" takes before or after");
      condition.after = at(side) == "after";
      if (kind != "beside") {
        most(5);
        condition.key = at(3);
      } else {
        condition.values.assign(row.begin() + 4, row.end());
      }
    } else if (kind == "repeated") {
      most(3);
      condition.kind = Kind::repeated;
    } else {
      throw refuse("unknown kind of condition \"" + kind + "\"");
    }
    try {
      // What is wrong with one about the steps beside is said with its column.
      if (!of_steps || !looks_beside(condition)) (void)case_condition_test(condition);
    } catch (const std::invalid_argument& error) {
      throw refuse(error.what());
    }
    if (groups.empty() || row[0] != group) groups.emplace_back();
    group = row[0];
    groups.back().push_back(std::move(condition));
  }
  return groups;
}

std::vector<std::vector<CaseCondition>> parse_case_conditions_json(std::string_view text) {
  std::vector<std::vector<std::string>> rows;
  try {
    rows = parse_admitted_variants_json(text);
  } catch (const std::invalid_argument&) {
    throw std::invalid_argument("case_conditions_json: expected a JSON array of [group, \"is\" or \"not\", kind, ...] arrays");
  }
  return read_case_condition_rows(rows, "case_conditions_json");
}

// The rows of step_conditions_json: as case_conditions_json has them, asked of
// each step by itself.
std::vector<std::vector<CaseCondition>> parse_step_conditions_json(std::string_view text) {
  constexpr const char* kName = "step_conditions_json";
  std::vector<std::vector<std::string>> rows;
  try {
    rows = parse_admitted_variants_json(text);
  } catch (const std::invalid_argument&) {
    throw std::invalid_argument(std::string(kName) + ": expected a JSON array of [group, \"is\" or \"not\", kind, ...] arrays");
  }
  auto groups = read_case_condition_rows(rows, kName, true);
  try {
    // On no log at all: whether each can be asked.
    (void)events_meeting(EventLog{}, groups);
  } catch (const std::invalid_argument& error) {
    throw std::invalid_argument(std::string(kName) + ": " + error.what());
  }
  return groups;
}

// The rows of own_columns_json (see parse_mine_params).
std::vector<OwnColumn> parse_own_columns_json(std::string_view text) {
  constexpr const char* kName = "own_columns_json";
  const auto refuse = [&](const std::string& why) { return std::invalid_argument(std::string(kName) + ": " + why); };
  std::vector<std::vector<std::string>> rows;
  try {
    rows = parse_admitted_variants_json(text);
  } catch (const std::invalid_argument&) {
    throw refuse("expected a JSON array of [\"column\", name, kind, ...] arrays, each followed by its own rows");
  }
  using Term = OwnColumn::Term;
  std::vector<OwnColumn> columns;
  std::vector<std::vector<std::string>> conditions;
  const auto take_conditions = [&] {
    if (!conditions.empty()) columns.back().rules.back().when = read_case_condition_rows(conditions, kName, columns.back().each_step);
    conditions.clear();
  };
  for (const auto& row : rows) {
    const auto at = [&](std::size_t index) { return index < row.size() ? row[index] : std::string(); };
    const auto what = at(0);
    if (what == "column" || what == "step column") {
      if (!columns.empty() && columns.back().kind == OwnColumn::Kind::rules) take_conditions();
      auto& column = columns.emplace_back();
      column.name = at(1);
      column.each_step = what == "step column";
      const auto kind = at(2);
      if (kind == "rules") {
        column.kind = OwnColumn::Kind::rules;
        column.otherwise = at(3);
      } else if (kind == "number") {
        column.kind = OwnColumn::Kind::number;
      } else if (kind == "taken") {
        column.kind = OwnColumn::Kind::taken;
        column.key = at(3);
        column.step = at(4);
        const auto which = at(5);
        if (which != "first" && which != "last" && which != "before" && which != "after")
          throw refuse("\"taken\" takes first or last, of a step before or after");
        column.first = which == "first";
        if (which == "before") column.beside = OwnColumn::Beside::before;
        if (which == "after") column.beside = OwnColumn::Beside::after;
      } else if (kind == "previous") {
        column.kind = OwnColumn::Kind::previous;
        column.among = at(3);
        if (at(4) != "step" && at(4) != "value") throw refuse("of the last case a step or a value is asked");
        (at(4) == "step" ? column.step : column.key) = at(5);
      } else {
        throw refuse("a column is of rules, a number, taken from a step or of the last case");
      }
      continue;
    }
    if (columns.empty()) throw refuse("the first row names a column");
    auto& column = columns.back();
    if (column.kind == OwnColumn::Kind::rules) {
      if (what == "value") {
        take_conditions();
        column.rules.push_back({at(1), {}});
      } else if (what == "when" && !column.rules.empty()) {
        conditions.emplace_back(row.begin() + 1, row.end());
      } else {
        throw refuse("a value is [\"value\", text], followed by its [\"when\", group, \"is\" or \"not\", kind, ...] rows");
      }
      continue;
    }
    if (column.kind != OwnColumn::Kind::number || what.size() != 1 || std::string_view("+-*/").find(what) == std::string_view::npos)
      throw refuse("a term is [\"+\", \"-\", \"*\" or \"/\", kind, ...]");
    Term term;
    term.sign = what.front();
    const auto kind = at(1);
    if (kind == "value") {
      term.kind = Term::Kind::value;
      term.key = at(2);
      term.step = at(3);
      const auto which = at(4);
      if (which == "last" || which.empty()) term.which = Term::Which::last;
      else if (which == "first") term.which = Term::Which::first;
      else if (which == "sum") term.which = Term::Which::sum;
      else if (which == "mean") term.which = Term::Which::mean;
      else if (which == "least") term.which = Term::Which::least;
      else if (which == "largest") term.which = Term::Which::largest;
      else if (which == "before") term.which = Term::Which::before;
      else if (which == "after") term.which = Term::Which::after;
      else throw refuse("of a column the last, first, sum, mean, least or largest number is taken");
    } else if (kind == "times") {
      term.kind = Term::Kind::times;
      term.step = at(2);
    } else if (kind == "turn" || kind == "place") {
      term.kind = kind == "turn" ? Term::Kind::turn : Term::Kind::place;
    } else if (kind == "distinct") {
      term.kind = Term::Kind::distinct;
      term.key = at(2);
      term.step = at(3);
    } else if (kind == "earlier") {
      term.kind = Term::Kind::earlier;
      term.key = at(2);
      if (at(3) != "any" && at(3) != "open") throw refuse("of earlier cases any or those still open are counted");
      term.which = at(3) == "open" ? Term::Which::open : Term::Which::any;
    } else if (kind == "since") {
      term.kind = Term::Kind::since;
      term.key = at(2);
      if (at(3) != "ended" && at(3) != "began") throw refuse("the time since the last case is counted from when it ended or began");
      term.which = at(3) == "began" ? Term::Which::began : Term::Which::ended;
      term.unit = parse_finite_double(trim_text(at(4)), kName);
    } else if (kind == "took") {
      term.kind = Term::Kind::took;
      term.key = at(2);
      term.unit = parse_finite_double(trim_text(at(3)), kName);
    } else if (kind == "streak") {
      term.kind = Term::Kind::streak;
      term.key = at(2);
      term.step = at(3);
    } else if (kind == "constant") {
      term.kind = Term::Kind::constant;
      term.number = parse_finite_double(trim_text(at(2)), kName);
    } else if (kind == "time") {
      term.kind = Term::Kind::time;
      term.from = read_case_moment(at(2), at(3), kName);
      term.to = read_case_moment(at(4), at(5), kName);
      term.unit = parse_finite_double(trim_text(at(6)), kName);
      if (auto written = trim_text(at(7)); !written.empty()) {
        term.working_days_off = take_days_off(written, kName);
        for (const auto& slot : parse_business_hour_slots(written, kName))
          term.working_slots.emplace_back(slot.start_seconds, slot.end_seconds);
      }
      term.key = at(8);
      term.start_day_first = at(9) == "true";
    } else {
      throw refuse("unknown kind of term \"" + kind + "\"");
    }
    column.terms.push_back(std::move(term));
  }
  if (!columns.empty() && columns.back().kind == OwnColumn::Kind::rules) take_conditions();
  for (const auto& column : columns) {
    try {
      (void)own_column_value(column);
    } catch (const std::invalid_argument& error) {
      throw refuse(error.what());
    }
  }
  return columns;
}

std::uint64_t parse_strict_u64(std::string_view value, std::string_view name) {
  std::uint64_t parsed = 0;
  const auto result = std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (value.empty() || result.ec != std::errc{} ||
      result.ptr != value.data() + value.size())
    throw std::invalid_argument(std::string(name) +
                                ": expected a non-negative integer, got '" +
                                std::string(value) + "'");
  return parsed;
}

double parse_strict_finite_double(std::string_view value, std::string_view name) {
  // strtod would also skip leading whitespace; the complete text must be a
  // number, so a leading space is rejected like any other stray character.
  if (value.empty() ||
      std::isspace(static_cast<unsigned char>(value.front())))
    throw std::invalid_argument(std::string(name) +
                                ": expected a finite number, got '" +
                                std::string(value) + "'");
  return parse_finite_double(value, name);
}

char parse_csv_delimiter(std::string_view value, std::string_view name) {
  if (value.size() != 1 || value[0] == '\0' || value[0] == '\r' || value[0] == '\n')
    throw std::invalid_argument(std::string(name) +
                                ": expected exactly one delimiter character other than NUL, CR or LF");
  return value[0];
}

std::string error_json(std::string_view message) {
  // Messages often echo request bytes, so the body must stay valid UTF-8
  // JSON whatever they contain: control characters are escaped, WTF-8
  // surrogate code units keep their identity as \uXXXX escapes, and any
  // other malformed byte becomes U+FFFD.
  static constexpr char hex[] = "0123456789abcdef";
  std::string out = "{\"error\": \"";
  out.reserve(message.size() + 14);
  const auto escape_unit = [&](unsigned unit) {
    out += "\\u";
    for (int shift = 12; shift >= 0; shift -= 4) out += hex[(unit >> shift) & 15];
  };
  for (std::size_t i = 0; i < message.size();) {
    const auto c = static_cast<unsigned char>(message[i]);
    if (c < 0x80) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
          if (c < 0x20) escape_unit(c);
          else out += static_cast<char>(c);
      }
      ++i;
      continue;
    }
    // The shared JSON policy (json_utf8.hpp): one U+FFFD per maximal
    // ill-formed subpart, as Python's errors="replace" decodes.
    if (const auto unit = detail::wtf8_surrogate_at(message, i)) {
      escape_unit(unit);
      i += 3;
      continue;
    }
    const auto [length, valid] = detail::utf8_unit(message, i);
    if (valid) out.append(message.substr(i, length));
    else out += "\\ufffd";
    i += length;
  }
  out += "\"}";
  return out;
}

DfgAlignmentOptions parse_dfg_alignment_params(const FieldLookup& field) {
  return parse_dfg_alignment_params(field, FieldPresence{});
}

DfgAlignmentOptions parse_dfg_alignment_params(const FieldLookup& field,
                                               const FieldPresence& present) {
  DfgAlignmentOptions o;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (!supplied(n) || v.empty()) throw std::invalid_argument(std::string(n)+": expected a value"); return v; };
  if (supplied("dfg_variant") || supplied("variant")) {
    const auto n = supplied("dfg_variant") ? "dfg_variant" : "variant";
    const auto v = require(n);
    if (v != "classic" && v != "CLASSIC" && v != "DFG_CLASSIC" && v != "Variants.CLASSIC")
      throw std::invalid_argument(std::string(n)+": expected classic");
  }
  auto parse_bound = [&](std::string_view n, std::size_t& dst) {
    if (!supplied(n)) return;
    dst = parse_nonnegative_size(require(n), n);
  };
  parse_bound("dfg_max_states", o.max_visited_states);
  if (supplied("max_visited_states")) parse_bound("max_visited_states", o.max_visited_states);
  if (supplied("dfg_max_time_ms")) o.max_time_ms = parse_nonnegative_size(require("dfg_max_time_ms"), "dfg_max_time_ms");
  if (supplied("max_time_ms")) o.max_time_ms = parse_nonnegative_size(require("max_time_ms"), "max_time_ms");
  if (supplied("dfg_activity_attribute")) {
    o.activity_attribute = selector_name(require("dfg_activity_attribute"));
    if (o.activity_attribute.empty())
      throw std::invalid_argument(
          "dfg_activity_attribute: expected a non-empty attribute name");
  }
  if (supplied("dfg_timestamp_attribute")) {
    o.timestamp_attribute = selector_name(require("dfg_timestamp_attribute"));
    if (o.timestamp_attribute.empty())
      throw std::invalid_argument(
          "dfg_timestamp_attribute: expected a non-empty attribute name");
  }
  const auto map_field = [&](std::string_view canonical, std::string_view json_name,
                             std::initializer_list<std::string_view> aliases,
                             std::map<std::string,double>& dst, bool& cost_supplied) {
    if (supplied(json_name)) {
      if (supplied(canonical) || std::any_of(aliases.begin(), aliases.end(), supplied))
        throw std::invalid_argument(std::string(json_name) +
                                    ": cannot coexist with a legacy cost carrier");
      const auto parsed = parse_alignment_cost_map(require(json_name), json_name);
      dst.insert(parsed.begin(), parsed.end());
      cost_supplied = true;
      return;
    }
    std::string_view found = canonical;
    if (!supplied(found)) for (auto a : aliases) if (supplied(a)) { found = a; break; }
    if (supplied(found)) {
      const auto value = require(found);
      dst = trim_text(value) == "{}" ? std::map<std::string,double>{}
                                     : parse_cost_map(value, found);
      cost_supplied = true;
    }
  };
  map_field("dfg_sync_cost", "dfg_sync_cost_json", {"sync_cost", "sync_costs", "dfg_sync_costs"}, o.sync_cost, o.sync_cost_supplied);
  map_field("dfg_model_move_cost", "dfg_model_move_cost_json", {"model_move_cost", "model_costs", "dfg_model_cost", "dfg_model_move_costs"}, o.model_move_cost, o.model_move_cost_supplied);
  map_field("dfg_log_move_cost", "dfg_log_move_cost_json", {"log_move_cost", "log_costs", "dfg_log_cost", "dfg_log_move_costs"}, o.log_move_cost, o.log_move_cost_supplied);
  map_field("dfg_internal_log_move_cost", "dfg_internal_log_move_cost_json", {"internal_log_move_cost", "internal_costs", "dfg_internal_cost", "dfg_internal_log_move_costs"}, o.internal_log_move_cost, o.internal_log_move_cost_supplied);
  return o;
}

EditDistanceOptions parse_edit_distance_params(const FieldLookup& field) {
  return parse_edit_distance_params(field, FieldPresence{});
}

EditDistanceOptions parse_edit_distance_params(const FieldLookup& field,
                                               const FieldPresence& present) {
  EditDistanceOptions o;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (!supplied(n) || v.empty()) throw std::invalid_argument(std::string(n)+": expected a value"); return v; };
  const std::string_view variant_name = supplied("edit_variant") ? "edit_variant" : (supplied("variant") ? "variant" : "");
  if (!variant_name.empty()) {
    const auto v = require(variant_name);
    if (v != "EDIT_DISTANCE" && v != "edit_distance" && v != "Variants.EDIT_DISTANCE")
      throw std::invalid_argument(std::string(variant_name)+": expected EDIT_DISTANCE");
  }
  const std::string_view anti_name = supplied("anti") ? "anti" : (supplied("perform_anti_alignment") ? "perform_anti_alignment" : "");
  if (!anti_name.empty()) o.perform_anti_alignment = parse_boolean(require(anti_name), anti_name);
  const std::string_view cost_name = supplied("deviation_cost") ? "deviation_cost" : (supplied("edit_deviation_cost") ? "edit_deviation_cost" : "");
  if (!cost_name.empty()) o.deviation_cost = parse_positive_u64(require(cost_name), cost_name);
  if (supplied("edit_activity_attribute")) {
    o.activity_attribute = selector_name(require("edit_activity_attribute"));
    if (o.activity_attribute.empty())
      throw std::invalid_argument(
          "edit_activity_attribute: expected a non-empty attribute name");
  }
  if (supplied("edit_timestamp_attribute")) {
    o.timestamp_attribute = selector_name(require("edit_timestamp_attribute"));
    if (o.timestamp_attribute.empty())
      throw std::invalid_argument(
          "edit_timestamp_attribute: expected a non-empty attribute name");
  }
  return o;
}

TokenReplayOptions parse_token_replay_params(const FieldLookup& field) {
  return parse_token_replay_params(field, FieldPresence{});
}

std::string parse_token_replay_input_adapter(const FieldLookup& field,
                                            const FieldPresence& present) {
  const auto name = std::string_view("token_replay_input_adapter");
  const auto value = field(name);
  if (!(present ? present(name) : !value.empty())) return "log";
  if (value == "log" || value == "stream" || value == "dataframe" || value == "lazyframe") return value;
  throw std::invalid_argument(
      "token_replay_input_adapter: expected log, stream, dataframe, or lazyframe");
}

TokenReplayOptions parse_token_replay_params(const FieldLookup& field,
                                            const FieldPresence& present) {
  TokenReplayOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  if (supplied("token_replay_variant")) {
    const auto value = field("token_replay_variant");
    if (value == "forward") options.variant = TokenReplayVariant::kForward;
    else if (value == "backwards") options.variant = TokenReplayVariant::kBackwards;
    else throw std::invalid_argument(
        "token_replay_variant: expected forward or backwards");
  }
  if (supplied("token_replay_activity_attribute")) {
    options.activity_attribute = selector_name(field("token_replay_activity_attribute"));
    if (options.activity_attribute.empty()) throw std::invalid_argument(
        "token_replay_activity_attribute: expected a non-empty name");
  }
  if (supplied("token_replay_case_id_attribute")) {
    options.case_id_attribute = selector_name(field("token_replay_case_id_attribute"));
    if (options.case_id_attribute.empty()) throw std::invalid_argument(
        "token_replay_case_id_attribute: expected a non-empty name");
  }
  if (supplied("token_replay_timestamp_attribute")) {
    options.timestamp_attribute = selector_name(field("token_replay_timestamp_attribute"));
    if (options.timestamp_attribute.empty()) throw std::invalid_argument(
        "token_replay_timestamp_attribute: expected a non-empty name");
  }
  if (supplied("token_replay_max_rows_to_materialize")) {
    options.max_rows_to_materialize = parse_nonnegative_size(
        field("token_replay_max_rows_to_materialize"),
        "token_replay_max_rows_to_materialize");
  }
  if (supplied("token_replay_disable_variants"))
    options.disable_variants = parse_boolean(field("token_replay_disable_variants"),
                                             "token_replay_disable_variants");
  if (supplied("token_replay_places_shortest_path_by_hidden"))
    options.places_shortest_path_by_hidden = parse_hidden_path_cache(
        field("token_replay_places_shortest_path_by_hidden"));
  for (const auto& [name, destination] : {
           std::pair<std::string_view, std::vector<std::string>*>{
               "token_replay_root_cause_string_attributes", &options.root_cause.string_attributes},
           {"token_replay_root_cause_numeric_attributes", &options.root_cause.numeric_attributes}}) {
    if (!supplied(name)) continue;
    const auto value = field(name);
    if (value.find_first_of("\r\n") != std::string::npos)
      throw std::invalid_argument(std::string(name) + ": attribute names cannot contain line breaks");
    if (trim_text(value).empty()) continue;
    std::size_t begin = 0;
    while (begin <= value.size()) {
      const auto comma = value.find(',', begin);
      const auto part = trim_text(value.substr(begin, comma == std::string::npos ? comma : comma - begin));
      if (part.empty())
        throw std::invalid_argument(std::string(name) + ": expected non-empty comma-separated attribute names");
      destination->push_back(part);
      if (comma == std::string::npos) break;
      begin = comma + 1;
    }
  }
  for (const auto& [name, destination] : {
           std::pair<std::string_view, bool*>{
               "token_replay_stop_immediately_unfit", &options.stop_immediately_unfit},
           {"token_replay_consider_remaining_in_fitness", &options.consider_remaining_in_fitness},
           {"token_replay_try_to_reach_final_marking_through_hidden", &options.try_to_reach_final_marking_through_hidden},
           {"token_replay_consider_activities_not_in_model_in_fitness", &options.consider_activities_not_in_model_in_fitness},
           {"token_replay_cleaning_token_flood", &options.cleaning_token_flood},
           {"token_replay_enable_pltr_fitness", &options.enable_pltr_fitness},
           {"token_replay_return_names", &options.return_names},
           {"token_replay_exhaustive_invisible_exploration", &options.exhaustive_invisible_exploration},
           {"token_replay_walk_through_hidden_transitions", &options.walk_through_hidden_transitions},
           {"token_replay_include_trace_diagnostics", &options.include_trace_diagnostics},
           {"token_replay_include_duration_diagnostics", &options.include_duration_diagnostics},
           {"token_replay_include_root_cause_diagnostics", &options.include_root_cause_diagnostics},
           {"token_replay_root_cause_enable_multiplier", &options.root_cause.enable_multiplier}}) {
    if (supplied(name)) *destination = parse_boolean(field(name), name);
  }
  return options;
}

AlignmentOptions parse_alignment_params(const FieldLookup& field) {
  return parse_alignment_params(field, FieldPresence{});
}

std::string parse_alignment_input_adapter(const FieldLookup& field,
                                         const FieldPresence& present) {
  const auto name = std::string_view("alignment_input_adapter");
  const auto value = field(name);
  if (!(present ? present(name) : !value.empty())) return "log";
  if (value == "log" || value == "stream" || value == "dataframe" ||
      value == "lazyframe") return value;
  throw std::invalid_argument(
      "alignment_input_adapter: expected log, stream, dataframe, or lazyframe");
}

AlignmentOptions parse_alignment_params(const FieldLookup& field,
                                        const FieldPresence& present) {
  AlignmentOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) -> std::string {
    const auto value = field(name);
    if (!supplied(name) || value.empty()) {
      throw std::invalid_argument(std::string(name) + ": expected a value");
    }
    return value;
  };
  if (supplied("alignment_activity_attribute")) {
    options.activity_attribute =
        selector_name(require("alignment_activity_attribute"));
    if (options.activity_attribute.empty()) {
      throw std::invalid_argument(
          "alignment_activity_attribute: expected a non-empty name");
    }
  }
  if (supplied("alignment_variant")) {
    const auto value = field("alignment_variant");
    if (value == "state_equation_a_star" || value == "VERSION_STATE_EQUATION_A_STAR") options.variant = AlignmentVariant::kStateEquationAStar;
    else if (value == "dijkstra_no_heuristics" || value == "VERSION_DIJKSTRA_NO_HEURISTICS") options.variant = AlignmentVariant::kDijkstraNoHeuristics;
    else if (value == "dijkstra_less_memory" || value == "VERSION_DIJKSTRA_LESS_MEMORY") options.variant = AlignmentVariant::kDijkstraLessMemory;
    else if (value == "discounted_a_star" || value == "VERSION_DISCOUNTED_A_STAR") options.variant = AlignmentVariant::kDiscountedAStar;
    else if (value == "generator_dijkstra_no_heuristics") options.variant = AlignmentVariant::kGeneratorDijkstraNoHeuristics;
    else if (value == "generator_dijkstra_less_memory") options.variant = AlignmentVariant::kGeneratorDijkstraLessMemory;
    else throw std::invalid_argument("alignment_variant: unknown variant '" + value + "'");
  }
  if (supplied("max_states")) options.max_states = parse_positive_size(require("max_states"), "max_states");
  if (supplied("max_alignments")) options.max_alignments = parse_positive_size(require("max_alignments"), "max_alignments");
  if (supplied("max_align_time")) {
    options.max_total_time_seconds = parse_finite_double(require("max_align_time"), "max_align_time");
    if (options.max_total_time_seconds < 0) throw std::invalid_argument("max_align_time: expected a non-negative number");
  }
  if (supplied("max_align_time_trace")) {
    options.max_time_seconds = parse_finite_double(require("max_align_time_trace"), "max_align_time_trace");
    if (options.max_time_seconds < 0) throw std::invalid_argument("max_align_time_trace: expected a non-negative number");
  }
  if (supplied("exponent")) {
    options.exponent = parse_finite_double(require("exponent"), "exponent");
    if (options.exponent <= 1.0) throw std::invalid_argument("exponent: expected a value greater than 1");
  }
  if (supplied("exponent") && supplied("theta"))
    throw std::invalid_argument("exponent and theta cannot both be supplied");
  if (supplied("theta")) {
    options.exponent = parse_finite_double(require("theta"), "theta");
    if (options.exponent <= 1.0) throw std::invalid_argument("theta: expected a value greater than 1");
  }
  if (supplied("synchronous_dijkstra")) options.synchronous_dijkstra = parse_boolean(require("synchronous_dijkstra"), "synchronous_dijkstra");
  if (supplied("cost_profile")) {
    const auto value = field("cost_profile");
    if (value == "legacy") options.cost_profile = AlignmentCostProfile::kLegacyUnit;
    else if (value == "standard") options.cost_profile = AlignmentCostProfile::kStandard;
    else throw std::invalid_argument("cost_profile: expected legacy or standard");
  }
  const auto parse_cost = [&](std::string_view name, std::optional<double>& destination) {
    if (!supplied(name)) return;
    const double parsed = parse_finite_double(require(name), name);
    if (parsed < 0) throw std::invalid_argument(std::string(name) + ": expected a non-negative number");
    destination = parsed;
  };
  parse_cost("trace_cost", options.default_trace_cost);
  parse_cost("model_cost", options.default_model_cost);
  parse_cost("silent_model_cost", options.default_silent_cost);
  parse_cost("sync_cost", options.default_sync_cost);
  if (supplied("alignment_trace_costs"))
    options.trace_costs = parse_alignment_cost_map(
        require("alignment_trace_costs"), "alignment_trace_costs");
  if (supplied("alignment_model_costs"))
    options.model_costs = parse_alignment_cost_map(
        require("alignment_model_costs"), "alignment_model_costs");
  if (supplied("alignment_sync_costs"))
    options.sync_costs = parse_alignment_cost_map(
        require("alignment_sync_costs"), "alignment_sync_costs");
  if (supplied("alignment_trace_costs_by_position"))
    options.trace_costs_by_position = parse_alignment_cost_array(
        require("alignment_trace_costs_by_position"),
        "alignment_trace_costs_by_position");
  if (supplied("alignment_model_costs_by_transition"))
    options.model_costs_by_transition = parse_alignment_cost_array(
        require("alignment_model_costs_by_transition"),
        "alignment_model_costs_by_transition");
  if (supplied("alignment_sync_costs_by_transition"))
    options.sync_costs_by_transition = parse_alignment_cost_array(
        require("alignment_sync_costs_by_transition"),
        "alignment_sync_costs_by_transition");
  if (supplied("alignment_initial_marking"))
    options.initial_marking = parse_int_marking(
        require("alignment_initial_marking"), "alignment_initial_marking");
  if (supplied("alignment_final_marking"))
    options.final_marking = parse_int_marking(
        require("alignment_final_marking"), "alignment_final_marking");
  if (options.variant != AlignmentVariant::kDiscountedAStar) {
    for (const auto name : {std::string_view{"exponent"}, std::string_view{"theta"}})
      if (supplied(name)) throw std::invalid_argument(std::string(name) + ": requires alignment_variant=discounted_a_star");
  }
  if (supplied("max_alignments") &&
      options.variant != AlignmentVariant::kGeneratorDijkstraNoHeuristics &&
      options.variant != AlignmentVariant::kGeneratorDijkstraLessMemory)
    throw std::invalid_argument("max_alignments: requires a generator alignment variant");
  if (supplied("synchronous_dijkstra") &&
      options.variant != AlignmentVariant::kDiscountedAStar)
    throw std::invalid_argument("synchronous_dijkstra: requires alignment_variant=discounted_a_star");
  return options;
}

ProcessTreeAlignmentOptions parse_process_tree_alignment_params(
    const FieldLookup& field) {
  return parse_process_tree_alignment_params(field, FieldPresence{});
}

ProcessTreeAlignmentOptions parse_process_tree_alignment_params(
    const FieldLookup& field, const FieldPresence& present) {
  ProcessTreeAlignmentOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) -> std::string {
    const auto value = field(name);
    if (!supplied(name) || value.empty()) {
      throw std::invalid_argument(std::string(name) + ": expected a value");
    }
    return value;
  };
  const auto normalize = [](std::string value) {
    std::string out;
    out.reserve(value.size());
    for (const char c : value) {
      if (c == '-' || c == ' ' || c == '.') out.push_back('_');
      else out.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
    }
    return out;
  };
  if (supplied("pt_alignment_variant")) {
    const auto raw = require("pt_alignment_variant");
    auto value = normalize(raw);
    if (value.rfind("variants_", 0) == 0) value.erase(0, 9);
    if (value == "search_graph_pt" || value == "search_graph" ||
        value == "searchgraphpt" || value == "search_graph_pt_variant") {
      options.variant = ProcessTreeAlignmentVariant::kSearchGraphPt;
    } else if (value == "dynamic_programming" || value == "dynamic_programming_pt" ||
               value == "dynamicprogramming") {
      options.variant = ProcessTreeAlignmentVariant::kDynamicProgramming;
    } else if (value == "milp") {
      options.variant = ProcessTreeAlignmentVariant::kMilp;
    } else if (value == "approximated_original" || value == "approximatedoriginal" ||
               value == "approx_original") {
      options.variant = ProcessTreeAlignmentVariant::kApproximatedOriginal;
    } else {
      throw std::invalid_argument("pt_alignment_variant: unknown variant '" + raw + "'");
    }
  }
  const auto parse_bound = [&](std::string_view name, std::size_t& target) {
    if (supplied(name)) target = parse_nonnegative_size(require(name), name);
  };
  parse_bound("pt_alignment_max_states", options.max_states);
  parse_bound("pt_alignment_max_trace_length", options.max_trace_length);
  parse_bound("pt_alignment_max_process_tree_height", options.max_process_tree_height);
  if (supplied("pt_alignment_batch_size")) {
    options.batch_size = parse_positive_size(require("pt_alignment_batch_size"),
                                              "pt_alignment_batch_size");
  }
  const auto parse_ms = [&](std::string_view name, double& target) {
    if (!supplied(name)) return;
    const auto parsed = parse_finite_double(require(name), name);
    if (parsed < 0.0) {
      throw std::invalid_argument(std::string(name) + ": expected a non-negative finite number");
    }
    target = parsed / 1000.0;
  };
  parse_ms("pt_alignment_max_time_ms", options.max_time_seconds);
  parse_ms("pt_alignment_max_total_time_ms", options.max_total_time_seconds);
  parse_ms("pt_alignment_max_trace_time_ms", options.max_trace_time_seconds);
  parse_ms("pt_alignment_max_per_trace_time_ms", options.max_per_trace_time_seconds);
  if (supplied("pt_alignment_use_global_cache")) {
    options.use_global_cache = parse_boolean(require("pt_alignment_use_global_cache"),
                                              "pt_alignment_use_global_cache");
  }
  if (supplied("pt_alignment_clear_cache")) {
    options.clear_cache = parse_boolean(require("pt_alignment_clear_cache"),
                                         "pt_alignment_clear_cache");
  }
  if (supplied("pt_alignment_activity_attribute")) {
    options.activity_attribute =
        selector_name(require("pt_alignment_activity_attribute"));
    if (options.activity_attribute.empty())
      throw std::invalid_argument(
          "pt_alignment_activity_attribute: expected a non-empty attribute name");
  }
  return options;
}

DecomposedAlignmentOptions parse_decomposed_alignment_params(const FieldLookup& field) {
  return parse_decomposed_alignment_params(field, FieldPresence{});
}

namespace {
DecomposedAlignmentOptions parse_decomposed_alignment_options(
    const FieldLookup& field, const FieldPresence& present,
    bool allow_zero_search_bounds) {
  DecomposedAlignmentOptions o;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (!supplied(n) || v.empty()) throw std::invalid_argument(std::string(n)+": expected a value"); return v; };
  if (supplied("variant")) { const auto v=require("variant"); if(v!="recompos_maximal"&&v!="RECOMPOS_MAXIMAL"&&v!="Variants.RECOMPOS_MAXIMAL") throw std::invalid_argument("variant: expected recompos_maximal"); }
  auto nonneg = [&](std::string_view n,double& d){ if(supplied(n)){ d=parse_finite_double(require(n),n); if(d<0) throw std::invalid_argument(std::string(n)+": expected a non-negative number"); }};
  nonneg("threshold_border_agreement",o.threshold_border_agreement); nonneg("max_time_trace",o.max_time_trace); nonneg("max_time_total",o.max_time_total);
  const auto states = [&](std::string_view name, std::size_t& destination) {
    if (!supplied(name)) return;
    destination = allow_zero_search_bounds ? parse_nonnegative_size(require(name), name)
                                           : parse_positive_size(require(name), name);
  };
  states("max_states", o.max_states);
  states("max_total_states", o.max_total_states);
  if(supplied("use_cache")) o.use_cache=parse_boolean(require("use_cache"),"use_cache"); if(supplied("clear_cache")) o.clear_cache=parse_boolean(require("clear_cache"),"clear_cache");
  nonneg("log_move_cost",o.log_move_cost); nonneg("model_move_cost",o.model_move_cost); nonneg("tau_move_cost",o.tau_model_cost); nonneg("tau_model_cost",o.tau_model_cost); nonneg("sync_move_cost",o.sync_cost); nonneg("sync_cost",o.sync_cost);
  const auto costs = [&](std::string_view legacy, std::string_view json_name,
                         std::unordered_map<std::string, double>& destination) {
    if (supplied(json_name)) {
      if (supplied(legacy))
        throw std::invalid_argument(std::string(json_name) +
                                    ": cannot coexist with a legacy cost carrier");
      destination = parse_alignment_cost_map(require(json_name), json_name);
    } else parse_activity_cost_field(field, present, legacy, destination);
  };
  costs("activity_log_costs", "activity_log_costs_json", o.activity_log_costs);
  costs("activity_model_costs", "activity_model_costs_json", o.activity_model_costs);
  costs("activity_sync_costs", "activity_sync_costs_json", o.activity_sync_costs);
  const auto marking = [&](std::string_view legacy, std::string_view json_name,
                           std::vector<std::size_t>& destination) {
    if (supplied(json_name)) {
      if (supplied(legacy))
        throw std::invalid_argument(std::string(json_name) +
                                    ": cannot coexist with a legacy marking carrier");
      destination = parse_size_marking_json(require(json_name), json_name);
    } else if (supplied(legacy)) destination = parse_marking(require(legacy), legacy);
  };
  marking("initial_marking", "initial_marking_json", o.initial_marking);
  marking("final_marking", "final_marking_json", o.final_marking);
  if (supplied("activity_attribute")) {
    o.activity_attribute = selector_name(require("activity_attribute"));
    if (o.activity_attribute.empty())
      throw std::invalid_argument(
          "activity_attribute: expected a non-empty attribute name");
  }
  return o;
}
}  // namespace

DecomposedAlignmentOptions parse_decomposed_alignment_params(
    const FieldLookup& field, const FieldPresence& present) {
  return parse_decomposed_alignment_options(field, present, false);
}

DecomposedAlignmentOptions parse_graph_alignment_decomposed_params(
    const FieldLookup& field, const FieldPresence& present) {
  return parse_decomposed_alignment_options(field, present, true);
}

PetriAntiAlignmentOptions parse_petri_anti_alignment_params(const FieldLookup& field) { return parse_petri_anti_alignment_params(field, FieldPresence{}); }
PetriAntiAlignmentOptions parse_petri_anti_alignment_params(const FieldLookup& field,const FieldPresence& present) {
  PetriAntiAlignmentOptions o; const auto supplied=[&](std::string_view n){return present?present(n):!field(n).empty();}; const auto require=[&](std::string_view n){auto v=field(n);if(!supplied(n)||v.empty())throw std::invalid_argument(std::string(n)+": expected a value");return v;};
  if(supplied("variant")){auto v=require("variant");if(v!="version_discounted_a_star"&&v!="VERSION_DISCOUNTED_A_STAR"&&v!="discounted_a_star")throw std::invalid_argument("variant: expected version_discounted_a_star");}
  if(supplied("exponent")){o.exponent=parse_finite_double(require("exponent"),"exponent");if(o.exponent<=1)throw std::invalid_argument("exponent: expected > 1");} if(supplied("epsilon")){o.epsilon=parse_finite_double(require("epsilon"),"epsilon");if(o.epsilon<0)throw std::invalid_argument("epsilon: expected non-negative");}
  if(supplied("marking_limit"))o.marking_limit=parse_positive_size(require("marking_limit"),"marking_limit"); if(supplied("max_states"))o.max_states=parse_nonnegative_size(require("max_states"),"max_states"); if(supplied("initial_marking"))o.initial_marking=parse_marking(require("initial_marking"),"initial_marking"); if(supplied("final_marking"))o.final_marking=parse_marking(require("final_marking"),"final_marking");
  if (supplied("activity_attribute")) {
    o.activity_attribute = selector_name(require("activity_attribute"));
    if (o.activity_attribute.empty())
      throw std::invalid_argument(
          "activity_attribute: expected a non-empty attribute name");
  }
  return o;
}
PetriMultiAlignmentOptions parse_petri_multi_alignment_params(const FieldLookup& field) { return parse_petri_multi_alignment_params(field, FieldPresence{}); }
PetriMultiAlignmentOptions parse_petri_multi_alignment_params(const FieldLookup& field,const FieldPresence& present) {
  PetriMultiAlignmentOptions o; const auto supplied=[&](std::string_view n){return present?present(n):!field(n).empty();}; const auto require=[&](std::string_view n){auto v=field(n);if(!supplied(n)||v.empty())throw std::invalid_argument(std::string(n)+": expected a value");return v;};
  if(supplied("variant")){auto v=require("variant");if(v!="version_discounted_a_star"&&v!="VERSION_DISCOUNTED_A_STAR"&&v!="discounted_a_star")throw std::invalid_argument("variant: expected version_discounted_a_star");} if(supplied("exponent")){o.exponent=parse_finite_double(require("exponent"),"exponent");if(o.exponent<=1)throw std::invalid_argument("exponent: expected > 1");} if(supplied("marking_limit"))o.marking_limit=parse_positive_size(require("marking_limit"),"marking_limit"); if(supplied("max_states"))o.max_states=parse_nonnegative_size(require("max_states"),"max_states"); if(supplied("initial_marking"))o.initial_marking=parse_marking(require("initial_marking"),"initial_marking"); if(supplied("final_marking"))o.final_marking=parse_marking(require("final_marking"),"final_marking");
  if (supplied("activity_attribute")) {
    o.activity_attribute = selector_name(require("activity_attribute"));
    if (o.activity_attribute.empty())
      throw std::invalid_argument(
          "activity_attribute: expected a non-empty attribute name");
  }
  return o;
}
ProcessTreeReductionOptions parse_process_tree_reduction_params(const FieldLookup& field) { return parse_process_tree_reduction_params(field, FieldPresence{}); }
ProcessTreeReductionOptions parse_process_tree_reduction_params(const FieldLookup& field,const FieldPresence& present) {
  ProcessTreeReductionOptions o; const auto supplied=[&](std::string_view n){return present?present(n):!field(n).empty();}; if(supplied("variant")){auto v=field("variant");if(v!="tree_tr_based"&&v!="TREE_TR_BASED")throw std::invalid_argument("variant: expected tree_tr_based");} if(supplied("activity_key"))o.activity_key=field("activity_key"); return o;
}

PetriNetReductionOptions parse_petri_net_reduction_params(
    const FieldLookup& field) {
  return parse_petri_net_reduction_params(field, FieldPresence{});
}

PetriNetReductionOptions parse_petri_net_reduction_params(
    const FieldLookup& field, const FieldPresence& present) {
  PetriNetReductionOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    auto value = field(name);
    if (!supplied(name) || value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("petri_reduction_initial_marking"))
    options.initial_marking = parse_signed_marking(
        require("petri_reduction_initial_marking"),
        "petri_reduction_initial_marking");
  if (supplied("petri_reduction_final_marking"))
    options.final_marking = parse_signed_marking(
        require("petri_reduction_final_marking"),
        "petri_reduction_final_marking");
  if (supplied("petri_reduction_parallel_place_fusion"))
    options.enable_parallel_place_fusion = parse_boolean(
        require("petri_reduction_parallel_place_fusion"),
        "petri_reduction_parallel_place_fusion");
  if (supplied("petri_reduction_abstraction"))
    options.enable_abstraction = parse_boolean(
        require("petri_reduction_abstraction"),
        "petri_reduction_abstraction");
  if (supplied("petri_reduction_preserve_join_bridges"))
    options.preserve_join_bridges = parse_boolean(
        require("petri_reduction_preserve_join_bridges"),
        "petri_reduction_preserve_join_bridges");
  return options;
}

EvaluationParams parse_evaluation_params(const FieldLookup& field) {
  return parse_evaluation_params(field, FieldPresence{});
}

std::string parse_evaluation_input_adapter(const FieldLookup& field,
                                         const FieldPresence& present) {
  const auto name = std::string_view("evaluation_input_adapter");
  const auto value = field(name);
  if (!(present ? present(name) : !value.empty())) return "log";
  if (value == "log" || value == "stream" || value == "dataframe" || value == "lazyframe") return value;
  throw std::invalid_argument(
      "evaluation_input_adapter: expected log, stream, dataframe, or lazyframe");
}

EvaluationParams parse_evaluation_params(const FieldLookup& field,
                                         const FieldPresence& present) {
  EvaluationParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (!supplied(name) || value.empty()) {
      throw std::invalid_argument(std::string(name) + ": expected a value");
    }
    return value;
  };
  // Family selection is optional and defaults to the complete composite
  // evaluation.  The
  // selected family does not gate parsing of the remaining fields below.
  if (supplied("evaluation_family")) {
    const auto value = require("evaluation_family");
    if (value == "replay_fitness") {
      params.family = EvaluationFamily::kReplayFitness;
    } else if (value == "precision") {
      params.family = EvaluationFamily::kPrecision;
    } else if (value == "generalization") {
      params.family = EvaluationFamily::kGeneralization;
    } else if (value == "simplicity") {
      params.family = EvaluationFamily::kSimplicity;
    } else if (value == "composite") {
      params.family = EvaluationFamily::kComposite;
    } else {
      throw std::invalid_argument(
          "evaluation_family: expected replay_fitness, precision, "
          "generalization, simplicity, or composite, got '" + value + "'");
    }
  }

  if (supplied("evaluation_activity_attribute")) {
    const auto value = selector_name(require("evaluation_activity_attribute"));
    if (value.empty()) {
      throw std::invalid_argument(
          "evaluation_activity_attribute: expected a non-empty name");
    }
    params.replay_fitness_options.activity_attribute = value;
    params.precision_options.activity_attribute = value;
    params.generalization_options.activity_attribute = value;
    params.composite_options.activity_attribute = value;
  }
  if (supplied("evaluation_case_id_attribute")) {
    const auto value = selector_name(require("evaluation_case_id_attribute"));
    if (value.empty()) {
      throw std::invalid_argument(
          "evaluation_case_id_attribute: expected a non-empty name");
    }
    params.replay_fitness_options.case_id_attribute = value;
    params.precision_options.case_id_attribute = value;
    params.generalization_options.case_id_attribute = value;
    params.composite_options.case_id_attribute = value;
  }
  if (supplied("evaluation_max_rows_to_materialize")) {
    const auto value = parse_nonnegative_size(
        require("evaluation_max_rows_to_materialize"),
        "evaluation_max_rows_to_materialize");
    params.replay_fitness_options.max_rows_to_materialize = value;
    params.precision_options.max_rows_to_materialize = value;
    params.generalization_options.max_rows_to_materialize = value;
    params.composite_options.max_rows_to_materialize = value;
  }
  if (supplied("evaluation_token_replay_variant")) {
    const auto value = require("evaluation_token_replay_variant");
    TokenReplayVariant variant;
    if (value == "forward" || value == "token_replay" ||
        value == "TOKEN_REPLAY") {
      variant = TokenReplayVariant::kForward;
    } else if (value == "backwards" || value == "BACKWARDS") {
      variant = TokenReplayVariant::kBackwards;
    } else {
      throw std::invalid_argument(
          "evaluation_token_replay_variant: expected forward or backwards, "
          "got '" + value + "'");
    }
    params.replay_fitness_options.token_replay_variant = variant;
    params.precision_options.token_replay_variant = variant;
  }
  if (supplied("fitness_consider_unknown_activities")) {
    params.replay_fitness_options
        .consider_activities_not_in_model_in_fitness =
        parse_boolean(require("fitness_consider_unknown_activities"),
                      "fitness_consider_unknown_activities");
  }
  if (supplied("fitness_cleaning_token_flood")) {
    params.replay_fitness_options.cleaning_token_flood =
        parse_boolean(require("fitness_cleaning_token_flood"),
                      "fitness_cleaning_token_flood");
  }

  const auto alignment_wire_name = [](std::string_view name) {
    if (name == "alignment_activity_attribute")
      return std::string_view{"evaluation_activity_attribute"};
    if (name == "alignment_variant")
      return std::string_view{"evaluation_alignment_variant"};
    if (name == "max_states")
      return std::string_view{"evaluation_alignment_max_states"};
    if (name == "max_alignments")
      return std::string_view{"evaluation_alignment_max_alignments"};
    if (name == "max_align_time")
      return std::string_view{"evaluation_alignment_max_time"};
    if (name == "max_align_time_trace")
      return std::string_view{"evaluation_alignment_max_time_trace"};
    if (name == "exponent")
      return std::string_view{"evaluation_alignment_exponent"};
    if (name == "theta")
      return std::string_view{"evaluation_alignment_theta"};
    if (name == "synchronous_dijkstra")
      return std::string_view{"evaluation_alignment_synchronous_dijkstra"};
    if (name == "cost_profile")
      return std::string_view{"evaluation_alignment_cost_profile"};
    if (name == "trace_cost")
      return std::string_view{"evaluation_alignment_trace_cost"};
    if (name == "model_cost")
      return std::string_view{"evaluation_alignment_model_cost"};
    if (name == "silent_model_cost")
      return std::string_view{"evaluation_alignment_silent_model_cost"};
    if (name == "sync_cost")
      return std::string_view{"evaluation_alignment_sync_cost"};
    return std::string_view{};
  };
  const auto alignment_lookup = [&](std::string_view name) {
    const auto wire = alignment_wire_name(name);
    return wire.empty() ? std::string{} : field(wire);
  };
  const auto alignment_present = [&](std::string_view name) {
    const auto wire = alignment_wire_name(name);
    return !wire.empty() && supplied(wire);
  };
  const bool decomposed_alignment =
      supplied("evaluation_alignment_variant") &&
      (require("evaluation_alignment_variant") == "recompos_maximal" ||
       field("evaluation_alignment_variant") == "RECOMPOS_MAXIMAL" ||
       field("evaluation_alignment_variant") ==
           "Variants.RECOMPOS_MAXIMAL");
  if (decomposed_alignment) {
    for (const auto name : {"evaluation_alignment_max_alignments",
                            "evaluation_alignment_exponent",
                            "evaluation_alignment_theta",
                            "evaluation_alignment_synchronous_dijkstra"}) {
      if (supplied(name)) {
        throw std::invalid_argument(
            std::string(name) +
            ": is not supported by recompos_maximal");
      }
    }
    if (supplied("evaluation_alignment_cost_profile") &&
        require("evaluation_alignment_cost_profile") != "standard") {
      throw std::invalid_argument(
          "evaluation_alignment_cost_profile: recompos_maximal requires "
          "standard costs");
    }
    const auto decomposed_wire_name = [](std::string_view name) {
      if (name == "variant")
        return std::string_view{"evaluation_alignment_variant"};
      if (name == "threshold_border_agreement")
        return std::string_view{
            "evaluation_alignment_threshold_border_agreement"};
      if (name == "max_time_trace")
        return std::string_view{"evaluation_alignment_max_time_trace"};
      if (name == "max_time_total")
        return std::string_view{"evaluation_alignment_max_time"};
      if (name == "max_states")
        return std::string_view{"evaluation_alignment_max_states"};
      if (name == "max_total_states")
        return std::string_view{"evaluation_alignment_max_total_states"};
      if (name == "use_cache")
        return std::string_view{"evaluation_alignment_use_cache"};
      if (name == "clear_cache")
        return std::string_view{"evaluation_alignment_clear_cache"};
      if (name == "log_move_cost")
        return std::string_view{"evaluation_alignment_trace_cost"};
      if (name == "model_move_cost")
        return std::string_view{"evaluation_alignment_model_cost"};
      if (name == "tau_model_cost")
        return std::string_view{"evaluation_alignment_silent_model_cost"};
      if (name == "sync_cost")
        return std::string_view{"evaluation_alignment_sync_cost"};
      return std::string_view{};
    };
    const auto decomposed_lookup = [&](std::string_view name) {
      const auto wire = decomposed_wire_name(name);
      return wire.empty() ? std::string{} : field(wire);
    };
    const auto decomposed_present = [&](std::string_view name) {
      const auto wire = decomposed_wire_name(name);
      return !wire.empty() && supplied(wire);
    };
    params.replay_fitness_options.decomposed_alignment_options =
        parse_decomposed_alignment_params(decomposed_lookup,
                                          decomposed_present);
    if (params.family == EvaluationFamily::kPrecision) {
      throw std::invalid_argument(
          "evaluation_alignment_variant: recompos_maximal is only available "
          "for replay fitness");
    }
  } else {
    for (const auto name : {
             "evaluation_alignment_threshold_border_agreement",
             "evaluation_alignment_max_total_states",
             "evaluation_alignment_use_cache",
             "evaluation_alignment_clear_cache"}) {
      if (supplied(name)) {
        throw std::invalid_argument(
            std::string(name) + ": requires recompos_maximal");
      }
    }
    auto alignment_options =
        parse_alignment_params(alignment_lookup, alignment_present);
    if (!supplied("evaluation_alignment_cost_profile")) {
      alignment_options.cost_profile = AlignmentCostProfile::kStandard;
    }
    if (!supplied("evaluation_alignment_variant")) {
      alignment_options.variant = AlignmentVariant::kStateEquationAStar;
    }
    params.replay_fitness_options.alignment_options =
        std::move(alignment_options);
  }

  const auto apply_evaluation_marking = [&](std::string_view name,
                                            bool initial_marking) {
    if (!supplied(name)) return;
    const auto marking = parse_int_marking(require(name), name);
    auto assign = [&](auto& options) {
      if (initial_marking) {
        options.initial_marking = marking;
      } else {
        options.final_marking = marking;
      }
    };
    assign(params.replay_fitness_options);
    assign(params.replay_fitness_options.alignment_options);
    assign(params.precision_options);
    assign(params.generalization_options);
    assign(params.composite_options);
    if (params.replay_fitness_options.decomposed_alignment_options) {
      std::vector<std::size_t> converted;
      converted.reserve(marking.size());
      for (const int tokens : marking) {
        converted.push_back(static_cast<std::size_t>(tokens));
      }
      if (initial_marking) {
        params.replay_fitness_options.decomposed_alignment_options
            ->initial_marking = std::move(converted);
      } else {
        params.replay_fitness_options.decomposed_alignment_options
            ->final_marking = std::move(converted);
      }
    }
  };
  apply_evaluation_marking("evaluation_initial_marking", true);
  apply_evaluation_marking("evaluation_final_marking", false);

  if (supplied("fitness_variant")) {
    const auto value = require("fitness_variant");
    if (value == "auto") {
      params.replay_fitness_variant = ReplayFitnessVariant::AUTO;
    } else if (value == "token_based") {
      params.replay_fitness_variant = ReplayFitnessVariant::TOKEN_BASED;
    } else if (value == "alignment_based") {
      params.replay_fitness_variant = ReplayFitnessVariant::ALIGNMENT_BASED;
    } else {
      throw std::invalid_argument(
          "fitness_variant: expected auto, token_based, or alignment_based, "
          "got '" + value + "'");
    }
  }

  if (supplied("precision_variant")) {
    const auto value = require("precision_variant");
    if (value == "auto") {
      params.precision_variant = PrecisionVariant::AUTO;
    } else if (value == "etconformance_token") {
      params.precision_variant = PrecisionVariant::ETCONFORMANCE_TOKEN;
    } else if (value == "align_etconformance") {
      params.precision_variant = PrecisionVariant::ALIGN_ETCONFORMANCE;
    } else if (value == "automaton_after_align") {
      params.precision_variant = PrecisionVariant::AUTOMATON_AFTER_ALIGN;
    } else {
      throw std::invalid_argument(
          "precision_variant: expected auto, etconformance_token, "
          "align_etconformance, or automaton_after_align, got '" + value +
          "'");
    }
  }
  if (supplied("precision_use_task_ids")) {
    params.precision_options.use_task_ids =
        parse_boolean(require("precision_use_task_ids"),
                      "precision_use_task_ids");
  }
  if (supplied("precision_max_states")) {
    params.precision_options.max_states =
        parse_positive_size(require("precision_max_states"),
                            "precision_max_states");
  }

  if (supplied("generalization_variant")) {
    const auto value = require("generalization_variant");
    if (value != "generalization_token") {
      throw std::invalid_argument(
          "generalization_variant: expected generalization_token, got '" +
          value + "'");
    }
    params.generalization_variant = GeneralizationVariant::GENERALIZATION_TOKEN;
  }

  if (params.replay_fitness_options.token_replay_variant ==
          TokenReplayVariant::kBackwards &&
      params.replay_fitness_options
          .consider_activities_not_in_model_in_fitness) {
    throw std::invalid_argument(
        "fitness_consider_unknown_activities: requires forward replay");
  }
  if (params.precision_options.use_task_ids &&
      params.precision_variant !=
          PrecisionVariant::AUTOMATON_AFTER_ALIGN) {
    throw std::invalid_argument(
        "precision_use_task_ids: requires automaton_after_align");
  }

  if (supplied("simplicity_variant")) {
    const auto value = require("simplicity_variant");
    if (value == "arc_degree") {
      params.simplicity_variant = SimplicityVariant::ARC_DEGREE;
    } else if (value == "extended_cardoso") {
      params.simplicity_variant = SimplicityVariant::EXTENDED_CARDOSO;
    } else if (value == "extended_cyclomatic") {
      params.simplicity_variant = SimplicityVariant::EXTENDED_CYCLOMATIC;
    } else {
      throw std::invalid_argument(
          "simplicity_variant: expected arc_degree, extended_cardoso, or "
          "extended_cyclomatic, got '" + value + "'");
    }
  }
  if (supplied("simplicity_arc_degree_k")) {
    params.simplicity_options.arc_degree_k =
        parse_ieee_double(require("simplicity_arc_degree_k"),
                           "simplicity_arc_degree_k");
  }
  if (supplied("simplicity_max_states")) {
    params.simplicity_options.max_states =
        parse_positive_size(require("simplicity_max_states"),
                            "simplicity_max_states");
  }
  if (supplied("simplicity_initial_marking")) {
    params.simplicity_options.initial_marking =
        parse_int_marking(require("simplicity_initial_marking"),
                          "simplicity_initial_marking");
  }
  if (supplied("simplicity_final_marking")) {
    params.simplicity_options.final_marking =
        parse_int_marking(require("simplicity_final_marking"),
                          "simplicity_final_marking");
  }
  const auto parse_composite_weight = [&](std::string_view name,
                                          double& destination) {
    if (!supplied(name)) return;
    destination = parse_ieee_double(require(name), name);
  };
  parse_composite_weight("fitness_weight",
                         params.composite_options.fitness_weight);
  parse_composite_weight("precision_weight",
                         params.composite_options.precision_weight);
  parse_composite_weight("simplicity_weight",
                         params.composite_options.simplicity_weight);
  parse_composite_weight("generalization_weight",
                         params.composite_options.generalization_weight);
  return params;
}

MineParams parse_mine_params(const FieldLookup& field) {
  return parse_mine_params(field, FieldPresence{});
}

MineParams parse_mine_params(const FieldLookup& field,
                             const FieldPresence& present) {
  MineParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };

  const bool exact_ltl = exact_ltl_requested(supplied);
  const auto exact_carrier = [&](std::string_view json,std::string_view file) {
    if(supplied(json)&&supplied(file))throw std::invalid_argument(std::string(json)+": JSON and File conflict by presence");
    return supplied(file)?field(file):field(json);
  };
  const bool full_heuristic = exact_heuristic_options_requested(supplied);
  if(full_heuristic) {
    for(const auto name : {"heuristic_variant","heuristic_activity_attribute","heuristic_case_id_attribute","heuristic_timestamp_attribute","heuristic_start_timestamp_attribute","heuristic_lifecycle_instance_attribute","dependency_threshold","and_threshold","min_edge_frequency","heuristic_min_activity_count","heuristic_connect_all","heuristic_decoration","heuristic_performance_aggregation","heuristic_business_hours","heuristic_business_hour_slots","heuristic_dfg_pre_cleaning_noise_threshold","heuristic_loop_length_two_threshold","heuristic_keep_once_per_case","heuristic_most_common_paths","heuristic_plusplus_decoration_selector","heuristic_plusplus_decoration_value","heuristic_plusplus_min_activity_count","heuristic_plusplus_min_frequency","heuristic_most_common_paths_json","heuristic_most_common_paths_file"})
      if(supplied(name))throw std::invalid_argument(std::string("heuristic_options_json: conflicts by presence with ")+name);
  }
  const bool segment_prefix_supplied =
      supplied("segment_prefix_activity") || supplied("segment_prefix_strict") ||
      supplied("segment_prefix_occurrence");
  const bool segment_suffix_supplied =
      supplied("segment_suffix_activity") || supplied("segment_suffix_strict") ||
      supplied("segment_suffix_occurrence");
  const bool segment_between_supplied =
      supplied("segment_between_starts") || supplied("segment_between_ends") ||
      supplied("segment_between_separator");
  if (segment_prefix_supplied || segment_suffix_supplied || segment_between_supplied) {
    SegmentFilterOptions options;
    const auto parse_occurrence = [&](std::string_view name) {
      const auto value = field(name);
      if (value == "first") return AnchorOccurrence::first;
      if (value == "last") return AnchorOccurrence::last;
      throw std::invalid_argument(std::string(name) + ": expected first or last");
    };
    if (segment_prefix_supplied) {
      if (!supplied("segment_prefix_activity") || field("segment_prefix_activity").empty())
        throw std::invalid_argument("segment_prefix_activity: required when segment prefix filtering is enabled");
      options.prefix.activity = field("segment_prefix_activity");
      if (supplied("segment_prefix_strict"))
        options.prefix.strict = parse_boolean(field("segment_prefix_strict"), "segment_prefix_strict");
      if (supplied("segment_prefix_occurrence"))
        options.prefix.occurrence = parse_occurrence("segment_prefix_occurrence");
      options.use_prefix = true;
    }
    if (segment_suffix_supplied) {
      if (!supplied("segment_suffix_activity") || field("segment_suffix_activity").empty())
        throw std::invalid_argument("segment_suffix_activity: required when segment suffix filtering is enabled");
      options.suffix.activity = field("segment_suffix_activity");
      if (supplied("segment_suffix_strict"))
        options.suffix.strict = parse_boolean(field("segment_suffix_strict"), "segment_suffix_strict");
      if (supplied("segment_suffix_occurrence"))
        options.suffix.occurrence = parse_occurrence("segment_suffix_occurrence");
      options.use_suffix = true;
    }
    if (segment_between_supplied) {
      if (!supplied("segment_between_starts") || !supplied("segment_between_ends"))
        throw std::invalid_argument("segment_between_starts and segment_between_ends: both are required");
      options.between.start_activities = parse_strict_csv(field("segment_between_starts"), "segment_between_starts");
      options.between.end_activities = parse_strict_csv(field("segment_between_ends"), "segment_between_ends");
      if (options.between.start_activities.empty() || options.between.end_activities.empty())
        throw std::invalid_argument("segment_between_starts/ends: at least one activity is required");
      if (supplied("segment_between_separator")) {
        options.between.case_id_separator = field("segment_between_separator");
        if (options.between.case_id_separator.empty())
          throw std::invalid_argument("segment_between_separator: must not be empty");
      }
      options.use_between = true;
    }
    params.segment = std::move(options);
    params.segment_enabled = true;
  }

  // Optional adjacent-path predicate. Presence of any path option opts in;
  // both predecessor and successor activities are required and all supplied
  // bounds/booleans are validated strictly.
  const bool path_supplied = supplied("path_predecessor") ||
                             supplied("path_successor") ||
                             supplied("path_min_performance") ||
                             supplied("path_max_performance") ||
                             supplied("path_positive") ||
                             supplied("path_activity_attribute") ||
                             supplied("path_timestamp_attribute") ||
                             supplied("path_business_hour_slots") ||
                             supplied("path_start_column") ||
                             supplied("path_start_day_first");
  if (path_supplied) {
    AdjacentPathFilterOptions options;
    if (!supplied("path_predecessor") || field("path_predecessor").empty())
      throw std::invalid_argument(
          "path_predecessor: required when path filtering is enabled");
    if (!supplied("path_successor") || field("path_successor").empty())
      throw std::invalid_argument(
          "path_successor: required when path filtering is enabled");
    options.predecessor = field("path_predecessor");
    options.successor = field("path_successor");
    if (supplied("path_activity_attribute")) {
      options.activity_attribute = field("path_activity_attribute");
      if (options.activity_attribute.empty())
        throw std::invalid_argument(
            "path_activity_attribute: must not be empty when supplied");
    }
    if (supplied("path_timestamp_attribute")) {
      options.timestamp_attribute = field("path_timestamp_attribute");
      if (options.timestamp_attribute.empty())
        throw std::invalid_argument(
            "path_timestamp_attribute: must not be empty when supplied");
    }
    if (supplied("path_min_performance")) {
      options.min_elapsed_seconds = parse_finite_double(
          field("path_min_performance"), "path_min_performance");
    }
    if (supplied("path_max_performance")) {
      options.max_elapsed_seconds = parse_finite_double(
          field("path_max_performance"), "path_max_performance");
    }
    if (options.max_elapsed_seconds &&
        options.min_elapsed_seconds.value_or(0.0) >
            *options.max_elapsed_seconds)
      throw std::invalid_argument(
          "path_min_performance: must be less than or equal to path_max_performance");
    if (supplied("path_positive"))
      options.positive = parse_boolean(field("path_positive"), "path_positive");
    // Round LM-C11: the wait bounds in working time ("waits over 1 working
    // day"), the weekly slots as the miners' business hours take them.
    if (auto value = trim_text(field("path_business_hour_slots"));
        !value.empty() && value != "none") {
      options.working_days_off = take_days_off(value, "path_business_hour_slots");
      for (const auto& slot :
           parse_business_hour_slots(value, "path_business_hour_slots"))
        options.working_slots.emplace_back(slot.start_seconds,
                                           slot.end_seconds);
    }
    // Round LM-C42: the waits to the successor's start on a log with a
    // step-start column, as the app's Process map and Timing measure them.
    options.successor_start_key = std::string(field("path_start_column"));
    if (const auto value = trim_text(field("path_start_day_first"));
        !value.empty()) {
      if (value != "true" && value != "false")
        throw std::invalid_argument(
            "path_start_day_first: expected true or false");
      options.start_day_first = value == "true";
    }
    params.path = std::move(options);
    params.path_enabled = true;
  }

  // Optional bounded temporal predicate. Presence of any ltl_* field opts in;
  // all supplied values are then parsed strictly so malformed requests fail
  // before a potentially surprising discovery run.
  const bool ltl_supplied = supplied("ltl_variant") ||
                            supplied("ltl_attribute_key") ||
                            supplied("ltl_attribute_values") ||
                            supplied("ltl_positive") ||
                            supplied("ltl_enable_timestamp") ||
                            supplied("ltl_timestamp_diff_boundaries") ||
                            supplied("ltl_resource_key");
  if(supplied("ltl_options_json")||supplied("ltl_options_file")) {
    for(const auto name:{"ltl_variant","ltl_attribute_key","ltl_attribute_values","ltl_positive","ltl_enable_timestamp","ltl_timestamp_diff_boundaries","ltl_resource_key","ltl_attribute_values_json","ltl_attribute_values_file"})
      if(supplied(name))throw std::invalid_argument(std::string("ltl_options_json: conflicts by presence with ")+name);
    params.ltl=parse_exact_ltl_options_json(exact_carrier("ltl_options_json","ltl_options_file"));params.ltl_enabled=true;
  } else if (ltl_supplied || exact_ltl) {
    LtlFilterOptions options;
    if (supplied("ltl_variant"))
      options.variant = parse_ltl_variant(field("ltl_variant"));
    if(exact_ltl && supplied("ltl_attribute_values"))throw std::invalid_argument("ltl_attribute_values_json: conflicts by presence with ltl_attribute_values");
    if (!exact_ltl && !supplied("ltl_attribute_values"))
      throw std::invalid_argument("ltl_attribute_values: field is required when LTL filtering is enabled");
    options.attribute_values = exact_ltl ? parse_exact_ltl_values_json(exact_carrier("ltl_attribute_values_json","ltl_attribute_values_file")) :
        parse_strict_csv(field("ltl_attribute_values"), "ltl_attribute_values");
    if (supplied("ltl_attribute_key")) options.attribute_key = field("ltl_attribute_key");
    if (supplied("ltl_resource_key")) options.resource_key = field("ltl_resource_key");
    if (supplied("ltl_positive"))
      options.positive = parse_boolean(field("ltl_positive"), "ltl_positive");
    if (supplied("ltl_enable_timestamp"))
      options.enable_timestamp = parse_boolean(field("ltl_enable_timestamp"), "ltl_enable_timestamp");
    if (supplied("ltl_timestamp_diff_boundaries"))
      options.timestamp_diff_boundaries = parse_ltl_boundaries(
          field("ltl_timestamp_diff_boundaries"), "ltl_timestamp_diff_boundaries");
    if (!exact_ltl) {
    if (options.variant != LtlFilterVariant::kEventuallyFollows &&
        (options.enable_timestamp || !options.timestamp_diff_boundaries.empty()))
      throw std::invalid_argument(
          "ltl_timestamp_diff_boundaries: timestamp bounds only apply to eventually_follows");
    if (options.variant == LtlFilterVariant::kEventuallyFollows &&
        options.enable_timestamp &&
        options.timestamp_diff_boundaries.size() != options.attribute_values.size() - 1)
      throw std::invalid_argument(
          "ltl_timestamp_diff_boundaries: expected one min:max pair per adjacent value pair");
    if (!options.enable_timestamp && !options.timestamp_diff_boundaries.empty())
      throw std::invalid_argument(
          "ltl_timestamp_diff_boundaries: requires ltl_enable_timestamp=true");
    const auto expected = options.variant == LtlFilterVariant::kEventuallyFollows ? 0u
                         : options.variant == LtlFilterVariant::kANextBNextC ? 3u
                         : options.variant == LtlFilterVariant::kFourEyes ? 2u : 1u;
    if ((expected == 0 && options.attribute_values.empty()) ||
        (expected != 0 && options.attribute_values.size() != expected))
      throw std::invalid_argument("ltl_attribute_values: wrong number of values for selected variant");
    }
    params.ltl = std::move(options);
    params.ltl_enabled = true;
  }

  // Optional overlap statistics.  The explicit boolean is the opt-in gate;
  // dependent fields are still parsed when present so malformed requests are
  // rejected deterministically before mining starts.
  const bool overlap_supplied = supplied("overlap") ||
                                supplied("overlap_activity_attribute") ||
                                supplied("overlap_start_attribute") ||
                                supplied("overlap_completion_attribute") ||
                                supplied("overlap_epsilon") ||
                                supplied("overlap_strict");
  if (overlap_supplied) {
    if (supplied("overlap"))
      params.overlap = parse_boolean(field("overlap"), "overlap");
    if (supplied("overlap_start_attribute"))
      params.overlap_options.start_timestamp_attribute =
          field("overlap_start_attribute");
    if (supplied("overlap_activity_attribute"))
      params.overlap_options.activity_attribute =
          field("overlap_activity_attribute");
    if (supplied("overlap_completion_attribute"))
      params.overlap_options.completion_timestamp_attribute =
          field("overlap_completion_attribute");
    if (supplied("overlap_epsilon")) {
      params.overlap_options.epsilon =
          parse_finite_double(field("overlap_epsilon"), "overlap_epsilon");
      if (params.overlap_options.epsilon < 0.0)
        throw std::invalid_argument(
            "overlap_epsilon: expected a finite non-negative number");
    }
    if (supplied("overlap_strict"))
      params.overlap_options.strict =
          parse_boolean(field("overlap_strict"), "overlap_strict");
    // Any dependent overlap field is an explicit request as well, preserving
    // useful form semantics when clients omit the checkbox value.
    if (!supplied("overlap")) params.overlap = true;
  }

  if (supplied("eventually_follows_start_attribute")) {
    params.eventually_follows.start_timestamp_attribute =
        field("eventually_follows_start_attribute");
    if (params.eventually_follows.start_timestamp_attribute.empty())
      throw std::invalid_argument(
          "eventually_follows_start_attribute: expected an attribute name");
  }
  if (supplied("eventually_follows_timestamp_attribute"))
    params.eventually_follows.timestamp_attribute =
        field("eventually_follows_timestamp_attribute");

  if (const auto value = field("case_column"); !value.empty()) {
    params.csv.case_id_column = value;
  }
  if (const auto value = field("activity_column"); !value.empty()) {
    params.csv.activity_column = value;
  }
  if (const auto value = field("timestamp_column"); !value.empty()) {
    params.csv.timestamp_column = value;
  }
  if (const auto value = field("resource_column"); !value.empty()) {
    params.csv.resource_column = value;
  }
  if (const auto value = field("lifecycle_column"); !value.empty()) {
    params.csv.lifecycle_column = value;
  }
  if (supplied("delimiter")) {
    params.csv.delimiter = parse_csv_delimiter(field("delimiter"), "delimiter");
  }
  if (supplied("xes_variant")) {
    params.xes.variant = parse_xes_import_variant(field("xes_variant"));
  }
  const auto parse_xes_selector = [&](std::string_view name,
                                      std::string& destination) {
    if (!supplied(name)) return;
    const auto value = field(name);
    if (value.empty()) {
      throw std::invalid_argument(std::string(name) + ": must not be empty");
    }
    destination = value;
  };
  parse_xes_selector("xes_case_attribute", params.xes.case_attribute);
  parse_xes_selector("xes_activity_attribute", params.xes.activity_attribute);
  parse_xes_selector("xes_timestamp_attribute", params.xes.timestamp_attribute);
  parse_xes_selector("xes_resource_attribute", params.xes.resource_attribute);
  parse_xes_selector("xes_lifecycle_attribute", params.xes.lifecycle_attribute);
  if (supplied("xes_require_timestamp")) {
    params.xes.require_timestamp = parse_boolean(
        field("xes_require_timestamp"), "xes_require_timestamp");
  }
  if (supplied("xes_timestamp_sort")) {
    params.xes.timestamp_sort =
        parse_boolean(field("xes_timestamp_sort"), "xes_timestamp_sort");
  }
  // Round LM-C4: the app's open keeps each XES date's own offset (a
  // deliberate divergence from the reference's wall clock labelled UTC).
  if (supplied("xes_keep_offsets")) {
    params.xes.keep_offsets =
        parse_boolean(field("xes_keep_offsets"), "xes_keep_offsets");
  }
  if (supplied("xes_reverse_sort")) {
    params.xes.reverse_sort =
        parse_boolean(field("xes_reverse_sort"), "xes_reverse_sort");
  }
  if (supplied("xes_max_traces")) {
    params.xes.max_traces =
        parse_nonnegative_size(field("xes_max_traces"), "xes_max_traces");
  }
  if (supplied("xes_attributes_to_read")) {
    params.xes.attributes_to_read = split_csv(field("xes_attributes_to_read"));
  }
  if (supplied("xes_max_decompressed_bytes")) {
    // A request may lower the decompression bound, or raise it up to the
    // server's ceiling (--max-xes-decompressed-bytes): one small .xes.gz
    // could otherwise inflate without limit.
    const auto requested = parse_positive_size(field("xes_max_decompressed_bytes"),
                                               "xes_max_decompressed_bytes");
    const auto ceiling = xes_decompressed_ceiling();
    if (requested > ceiling)
      throw std::invalid_argument(
          "xes_max_decompressed_bytes " + std::to_string(requested) +
          " is above the server's ceiling of " + std::to_string(ceiling) +
          " bytes; start minera_server with --max-xes-decompressed-bytes " +
          std::to_string(requested) + " (or more) to allow it");
    params.xes.max_decompressed_bytes = requested;
  }

  // Optional log-preprocessing filters, applied before discovery.
  if (const auto value = field("time_from"); !value.empty()) {
    params.filter.time_from = value;
  }
  if (const auto value = field("time_to"); !value.empty()) {
    params.filter.time_to = value;
  }
  if (const auto value = field("time_mode"); !value.empty()) {
    const auto mode = parse_time_filter_mode(value);
    if (!mode) {
      throw std::invalid_argument(
          "time_mode: expected events, traces_contained, "
          "traces_intersecting, traces_starting or traces_completing, got '" +
          value + "'");
    }
    params.filter.time_mode = *mode;
  }
  const bool case_duration_min_supplied =
      supplied("case_duration_min") || supplied("min_case_performance");
  const bool case_duration_max_supplied =
      supplied("case_duration_max") || supplied("max_case_performance");
  if (case_duration_min_supplied || case_duration_max_supplied) {
    const auto duration_field = [&](std::string_view primary,
                                    std::string_view alias) {
      return supplied(primary) ? primary : alias;
    };
    if (case_duration_min_supplied) {
      const auto name = duration_field("case_duration_min", "min_case_performance");
      params.filter.min_case_duration_seconds =
          parse_finite_double(field(name), name);
    }
    if (case_duration_max_supplied) {
      const auto name = duration_field("case_duration_max", "max_case_performance");
      params.filter.max_case_duration_seconds =
          parse_finite_double(field(name), name);
    }
    if (params.filter.max_case_duration_seconds &&
        params.filter.min_case_duration_seconds.value_or(0.0) >
            *params.filter.max_case_duration_seconds) {
      throw std::invalid_argument(
          "case_duration_min: must not exceed case_duration_max");
    }
  }
  // Round LM-C10: the case duration bounds in working time ("cases over 3
  // working days"), the weekly slots as the miners' business hours take them.
  if (auto value = trim_text(field("case_duration_business_hour_slots"));
      !value.empty() && value != "none") {
    params.filter.case_duration_working_days_off =
        take_days_off(value, "case_duration_business_hour_slots");
    for (const auto& slot :
         parse_business_hour_slots(value, "case_duration_business_hour_slots"))
      params.filter.case_duration_working_slots.emplace_back(
          slot.start_seconds, slot.end_seconds);
  }
  // Round LM-C41: the step-start column a case's duration counts from (a CSV
  // log's "Start Time" or "Beginn"), and whether its numeric dates are
  // day-first, as the app's Timing reads it.
  params.filter.case_duration_start_key =
      std::string(field("case_duration_start_column"));
  if (const auto value = trim_text(field("case_duration_start_day_first"));
      !value.empty()) {
    if (value != "true" && value != "false")
      throw std::invalid_argument(
          "case_duration_start_day_first: expected true or false");
    params.filter.case_duration_start_day_first = value == "true";
  }
  const bool max_cases_supplied = supplied("max_cases") ||
                                  supplied("max_no_cases") ||
                                  supplied("case_limit");
  if (max_cases_supplied) {
    const auto max_cases_field = supplied("max_cases")
                                     ? std::string_view("max_cases")
                                     : supplied("max_no_cases")
                                           ? std::string_view("max_no_cases")
                                           : std::string_view("case_limit");
    params.filter.max_cases = parse_nonnegative_size(
        field(max_cases_field), max_cases_field);
  }

  // Seeded sampling (pm4py.sample_cases / sample_events), the first filter
  // step. With sampling requested, `seed` is accepted as an alias of
  // `sample_seed`; without either a fresh seed is drawn and the response
  // reports it.
  const bool sample_cases_supplied = supplied("sample_cases");
  const bool sample_events_supplied = supplied("sample_events");
  const bool sample_input_supplied = supplied("sample_input");
  if (sample_cases_supplied || sample_events_supplied) {
    const bool sample_seed_supplied =
        supplied("sample_seed") || supplied("seed");
    LogSamplingOptions sampling;
    if (sample_cases_supplied)
      sampling.cases =
          parse_nonnegative_size(field("sample_cases"), "sample_cases");
    if (sample_events_supplied)
      sampling.events =
          parse_nonnegative_size(field("sample_events"), "sample_events");
    if (sample_seed_supplied) {
      if (supplied("sample_seed") && supplied("seed"))
        throw std::invalid_argument("sample_seed: conflicts with seed");
      const auto name = supplied("sample_seed") ? std::string_view("sample_seed")
                                                : std::string_view("seed");
      const auto seed = parse_nonnegative_u64(field(name), name);
      if (seed > 0xffffffffULL)
        throw std::invalid_argument(std::string(name) +
                                    ": must be at most 4294967295");
      sampling.seed = static_cast<std::uint32_t>(seed);
    } else {
      sampling.seed = random_sample_seed();
    }
    if (sample_input_supplied) {
      const auto input = parse_sample_input(field("sample_input"));
      if (!input)
        throw std::invalid_argument(
            "sample_input: expected dataframe, event_log, or event_stream");
      sampling.input = *input;
    }
    params.filter.sampling = sampling;
  } else if (supplied("sample_seed") || sample_input_supplied) {
    throw std::invalid_argument(
        std::string(sample_input_supplied ? "sample_input" : "sample_seed") +
        ": requires sample_cases or sample_events");
  }

  // Frequency-based activity/attribute projections.  The maximum-activity
  // field accepts the common aliases so old clients can opt into the same
  // deterministic top-value filter.  Relative occurrence defaults to the
  // activity field and counts each value once per case unless requested
  // otherwise.
  const bool top_activities_supplied =
      supplied("max_activities") || supplied("max_no_activities") ||
      supplied("top_activity_limit") ||
      supplied("top_activities_attribute_key");
  if (top_activities_supplied) {
    const auto limit_field = supplied("max_activities")
                                 ? std::string_view("max_activities")
                                 : supplied("max_no_activities")
                                       ? std::string_view("max_no_activities")
                                       : std::string_view("top_activity_limit");
    if (!supplied(limit_field)) {
      throw std::invalid_argument(
          "max_activities: a non-negative activity limit is required");
    }
    TopActivitiesFilterOptions top;
    top.max_activities = parse_nonnegative_size(
        field(limit_field), limit_field);
    if (supplied("top_activities_attribute_key"))
      top.attribute_key = field("top_activities_attribute_key");
    params.filter.top_activities = std::move(top);
  }

  const bool relative_occurrence_supplied =
      supplied("relative_attribute_key") ||
      supplied("relative_attribute_stake") ||
      supplied("relative_attribute_keep_once_per_case") ||
      supplied("relative_attribute_keep_once");
  if (relative_occurrence_supplied) {
    RelativeAttributeOccurrenceFilterOptions relative;
    if (supplied("relative_attribute_key"))
      relative.attribute_key = field("relative_attribute_key");
    if (supplied("relative_attribute_stake")) {
      relative.min_relative_stake = parse_finite_double(
          field("relative_attribute_stake"), "relative_attribute_stake");
      if (relative.min_relative_stake < 0.0 ||
          relative.min_relative_stake > 1.0) {
        throw std::invalid_argument(
            "relative_attribute_stake: expected a number in [0, 1]");
      }
    }
    const auto keep_field = supplied("relative_attribute_keep_once_per_case")
                                ? std::string_view(
                                      "relative_attribute_keep_once_per_case")
                                : std::string_view("relative_attribute_keep_once");
    if (supplied(keep_field)) {
      relative.keep_once_per_case = parse_boolean(
          field(keep_field), keep_field);
    }
    params.filter.relative_attribute_occurrence = std::move(relative);
  }
  const bool threshold_key_supplied =
      supplied("attribute_occurrence_key") || supplied("attribute_threshold_key");
  const bool threshold_min_supplied =
      supplied("attribute_occurrence_min") || supplied("attribute_threshold");
  if (threshold_key_supplied || threshold_min_supplied) {
    const auto key_field = supplied("attribute_occurrence_key")
                               ? std::string_view("attribute_occurrence_key")
                               : std::string_view("attribute_threshold_key");
    const auto min_field = supplied("attribute_occurrence_min")
                               ? std::string_view("attribute_occurrence_min")
                               : std::string_view("attribute_threshold");
    if (!threshold_min_supplied)
      throw std::invalid_argument(
          "attribute_occurrence_min: required for threshold filtering");
    AttributeOccurrenceThresholdFilterOptions threshold;
    if (threshold_key_supplied) threshold.attribute_key = field(key_field);
    threshold.min_occurrences = parse_nonnegative_size(
        field(min_field), min_field);
    params.filter.attribute_occurrence_threshold = std::move(threshold);
  }
  // Label lists also accept a JSON string array under `<name>_json`, so a
  // label may contain commas or edge spaces. The comma-joined form stays for
  // command-line callers and splits on every comma, trimming spaces.
  const auto label_list = [&](std::string_view name)
      -> std::optional<std::vector<std::string>> {
    const auto json_name = std::string(name) + "_json";
    if (supplied(json_name)) {
      if (supplied(name))
        throw std::invalid_argument(json_name + ": conflicts by presence with " + std::string(name));
      try {
        return parse_exact_ltl_values_json(field(json_name));
      } catch (const std::exception& error) {
        throw std::invalid_argument(json_name + ": expected a JSON array of strings (" + error.what() + ")");
      }
    }
    const auto value = field(name);
    if (value.empty()) return std::nullopt;
    return split_csv(value);
  };
  if (auto values = label_list("keep_activities")) {
    params.filter.keep_activities = std::move(*values);
  }
  if (auto values = label_list("remove_activities")) {
    params.filter.remove_activities = std::move(*values);
  }
  if (auto values = label_list("keep_resources")) {
    params.filter.keep_resources = std::move(*values);
  }
  if (auto values = label_list("remove_resources")) {
    params.filter.remove_resources = std::move(*values);
  }
  if (auto values = label_list("keep_lifecycles")) {
    params.filter.keep_lifecycles = std::move(*values);
  }
  if (auto values = label_list("remove_lifecycles")) {
    params.filter.remove_lifecycles = std::move(*values);
  }
  if (supplied("activity_with_lifecycle"))
    params.filter.activity_with_lifecycle =
        parse_boolean(field("activity_with_lifecycle"), "activity_with_lifecycle");
  // Round LM-C43: steps given another name, as a JSON array of [from, to]
  // pairs ([["Reminder 1","Reminder"],["Reminder 2","Reminder"]]); round
  // LM-C44: resources the same way (rename_resources_json).
  const auto rename_pairs = [&](const char* name, const char* thing) {
    std::vector<std::pair<std::string, std::string>> renames;
    const auto value = trim_text(field(name));
    if (value.empty()) return renames;
    const std::string shape = std::string(name) + ": expected a JSON array of [old name, new name] pairs";
    std::vector<std::vector<std::string>> pairs;
    try {
      pairs = parse_admitted_variants_json(value);
    } catch (const std::invalid_argument&) {
      throw std::invalid_argument(shape);
    }
    std::unordered_set<std::string> seen;
    for (auto& pair : pairs) {
      if (pair.size() != 2) throw std::invalid_argument(shape);
      if (pair[0].empty() || pair[1].empty())
        throw std::invalid_argument(std::string(name) + ": a " + thing + "'s old and new name must not be empty");
      if (!seen.insert(pair[0]).second)
        throw std::invalid_argument(std::string(name) + ": \"" + pair[0] + "\" is named twice");
      renames.emplace_back(std::move(pair[0]), std::move(pair[1]));
    }
    return renames;
  };
  params.filter.rename_activities = rename_pairs("rename_activities_json", "step");
  // Round LM-C46: handovers of work kept or left out, as [from, to] resource
  // pairs ([["Huber","Kaya"]]); JSON since names hold commas ("Schulz, Anna").
  const auto handover_pairs = [&](const char* name) {
    std::vector<std::pair<std::string, std::string>> handovers;
    const auto value = trim_text(field(name));
    if (value.empty()) return handovers;
    const std::string shape = std::string(name) + ": expected a JSON array of [from resource, to resource] pairs";
    std::vector<std::vector<std::string>> pairs;
    try {
      pairs = parse_admitted_variants_json(value);
    } catch (const std::invalid_argument&) {
      throw std::invalid_argument(shape);
    }
    for (auto& pair : pairs) {
      if (pair.size() != 2) throw std::invalid_argument(shape);
      if (pair[0].empty() || pair[1].empty())
        throw std::invalid_argument(std::string(name) + ": a handover needs both resources");
      handovers.emplace_back(std::move(pair[0]), std::move(pair[1]));
    }
    return handovers;
  };
  // Round LM-C55: more columns' values on whole cases, each as [column, step
  // or "", "keep" or "remove", value, ...] ([["Priority","","keep","P1"]]).
  if (const auto value = trim_text(field("attribute_conditions_json")); !value.empty()) {
    const std::string shape =
        "attribute_conditions_json: expected a JSON array of [column, step or \"\", \"keep\" or \"remove\", value, ...] arrays";
    std::vector<std::vector<std::string>> rows;
    try {
      rows = parse_admitted_variants_json(value);
    } catch (const std::invalid_argument&) {
      throw std::invalid_argument(shape);
    }
    for (auto& row : rows) {
      if (row.size() < 4 || (row[2] != "keep" && row[2] != "remove")) throw std::invalid_argument(shape);
      if (row[0].empty()) throw std::invalid_argument("attribute_conditions_json: a condition needs a column");
      AttributeCondition condition;
      condition.key = std::move(row[0]);
      condition.activity = std::move(row[1]);
      auto& values = row[2] == "keep" ? condition.keep_values : condition.remove_values;
      values.assign(std::make_move_iterator(row.begin() + 3), std::make_move_iterator(row.end()));
      params.filter.attribute_conditions.push_back(std::move(condition));
    }
  }
  // Round LM-C233: conditions on whole cases in groups, each as [group, "is" or
  // "not", kind, ...] with what its kind takes; the conditions of a group stand
  // together, and one of them has to be met:
  //   ["1","is","step","Approve","2",""]            done at least twice
  //   ["1","is","value","Region","","Nord","West"]  (column, step or "", values)
  //   ["2","is","text","Note","","refund"], ["2","is","blank","Order no",""]
  //   ["2","is","number","Amount","","10000",""]    (column, step, from, to)
  //   ["2","is","number","Amount","","10000","","sum"]  what they add up to
  //   ["3","is","duration","864000","","slots","start column","day first"]
  //   ["3","is","span","Triage","Resolved","86400","","slots"]
  //   ["4","not","first","Phone call"], ["4","is","last","Paid","Closed"]
  //   ["5","is","follows","Paid","Sent","directly" or "later"]
  if (const auto value = trim_text(field("case_conditions_json")); !value.empty()) {
    params.filter.case_conditions = parse_case_conditions_json(value);
  }
  // Round LM-C240: which steps count, in the same groups, each asked of a step
  // by itself and of those beside it ("repeated", "beside", "alike"):
  //   ["1","not","value","org:resource","","System"], ["2","not","repeated"]
  if (const auto value = trim_text(field("step_conditions_json")); !value.empty()) {
    params.filter.step_conditions = parse_step_conditions_json(value);
  }
  // Round LM-C56: the time from one step to another ("Triage to Resolved
  // over 2 days"), kept or left out; bounds in seconds, working time with
  // business-hour slots as the case duration takes them.
  {
    const auto from = std::string(field("step_span_from")), to = std::string(field("step_span_to"));
    const bool any_span = !from.empty() || !to.empty() || supplied("step_span_min") || supplied("step_span_max") ||
                          !trim_text(field("step_span_mode")).empty();
    if (any_span) {
      if (from.empty() || to.empty())
        throw std::invalid_argument("step_span_from and step_span_to: the time between two steps needs both steps");
      StepSpanFilter span;
      span.from = from;
      span.to = to;
      if (supplied("step_span_min")) span.min_seconds = parse_finite_double(field("step_span_min"), "step_span_min");
      if (supplied("step_span_max")) span.max_seconds = parse_finite_double(field("step_span_max"), "step_span_max");
      if (span.min_seconds && span.max_seconds && *span.min_seconds > *span.max_seconds)
        throw std::invalid_argument("step_span_min: must not exceed step_span_max");
      if (const auto mode = trim_text(field("step_span_mode")); !mode.empty()) {
        if (mode != "keep" && mode != "remove") throw std::invalid_argument("step_span_mode: expected keep or remove");
        span.keep = mode == "keep";
      }
      if (auto value = trim_text(field("step_span_business_hour_slots")); !value.empty() && value != "none") {
        span.working_days_off = take_days_off(value, "step_span_business_hour_slots");
        for (const auto& slot : parse_business_hour_slots(value, "step_span_business_hour_slots"))
          span.working_slots.emplace_back(slot.start_seconds, slot.end_seconds);
      }
      params.filter.step_span = std::move(span);
    }
  }
  params.filter.keep_handovers = handover_pairs("keep_handovers_json");
  params.filter.remove_handovers = handover_pairs("remove_handovers_json");
  params.filter.rename_resources = rename_pairs("rename_resources_json", "resource");
  // Round LM-C45: other columns' values the same way, as [column, old value,
  // new value] triples ([["Region","nord","Nord"]]).
  if (const auto value = trim_text(field("rename_values_json")); !value.empty()) {
    const std::string shape = "rename_values_json: expected a JSON array of [column, old value, new value] triples";
    std::vector<std::vector<std::string>> triples;
    try {
      triples = parse_admitted_variants_json(value);
    } catch (const std::invalid_argument&) {
      throw std::invalid_argument(shape);
    }
    std::set<std::pair<std::string, std::string>> seen;
    for (auto& triple : triples) {
      if (triple.size() != 3) throw std::invalid_argument(shape);
      if (triple[0].empty()) throw std::invalid_argument("rename_values_json: a column must be named");
      if (triple[1].empty() || triple[2].empty())
        throw std::invalid_argument("rename_values_json: a value's old and new text must not be empty");
      if (!seen.emplace(triple[0], triple[1]).second)
        throw std::invalid_argument("rename_values_json: \"" + triple[1] + "\" in " + triple[0] + " is named twice");
      params.filter.rename_values.push_back({std::move(triple[0]), std::move(triple[1]), std::move(triple[2])});
    }
  }
  // Round LM-C235: columns of the reader's own, each a row that names it and
  // the rows it is worked out by:
  //   ["column","Late","rules","No"]                its value where no rule holds
  //   ["value","Yes"], ["when","1","is","gap",...]  a value and its conditions,
  //                                                 as case_conditions_json has them
  //   ["column","Margin","number"]
  //   ["+","value","Invoiced","","last"], ["-","value","Ordered","","last"]
  //   ["/","times","Check"], ["+","distinct","org:resource",""], ["*","constant","1.19"]
  //   ["+","time","step","Order","column","Promised date","86400","slots","start column","day first"]
  //   ["column","Approver","taken","org:resource","Approve","last"]
  if (const auto value = trim_text(field("own_columns_json")); !value.empty()) {
    params.filter.own_columns = parse_own_columns_json(value);
  }
  if (const auto value = field("attribute_key"); !value.empty()) {
    params.filter.attribute_key = value;
  }
  if (auto values = label_list("keep_attribute_values")) {
    params.filter.keep_attribute_values = std::move(*values);
  }
  if (auto values = label_list("remove_attribute_values")) {
    params.filter.remove_attribute_values = std::move(*values);
  }
  if (const auto value = field("case_attribute_key"); !value.empty()) {
    params.filter.case_attribute_key = value;
  }
  if (auto values = label_list("keep_case_attribute_values")) {
    params.filter.keep_case_attribute_values = std::move(*values);
  }
  if (auto values = label_list("remove_case_attribute_values")) {
    params.filter.remove_case_attribute_values = std::move(*values);
  }
  if (const auto value = field("attribute_activity"); !value.empty()) {
    params.filter.attribute_activity = value;
  }
  if (auto values = label_list("keep_case_ids")) {
    params.filter.keep_case_ids = std::move(*values);
  }
  if (auto values = label_list("remove_case_ids")) {
    params.filter.remove_case_ids = std::move(*values);
  }
  if (const auto value = field("attribute_mode"); !value.empty()) {
    const auto mode = parse_attribute_filter_mode(value);
    if (!mode) {
      throw std::invalid_argument(
          "attribute_mode: expected events or traces, got '" + value + "'");
    }
    params.filter.attribute_mode = *mode;
  }
  const bool numeric_attribute_supplied =
      supplied("numeric_attribute_key") || supplied("numeric_attribute_min") ||
      supplied("numeric_attribute_max") || supplied("numeric_attribute_mode") ||
      supplied("numeric_attribute_positive");
  if (numeric_attribute_supplied) {
    NumericAttributeFilterOptions numeric;
    if (!supplied("numeric_attribute_key") ||
        field("numeric_attribute_key").empty()) {
      throw std::invalid_argument(
          "numeric_attribute_key: required when numeric filtering is enabled");
    }
    numeric.attribute_key = field("numeric_attribute_key");
    if (supplied("numeric_attribute_min")) {
      numeric.min_value = parse_finite_double(
          field("numeric_attribute_min"), "numeric_attribute_min");
    }
    if (supplied("numeric_attribute_max")) {
      numeric.max_value = parse_finite_double(
          field("numeric_attribute_max"), "numeric_attribute_max");
    }
    if (!numeric.min_value && !numeric.max_value) {
      throw std::invalid_argument(
          "numeric_attribute_min/max: at least one bound is required");
    }
    if (numeric.max_value && numeric.min_value &&
        *numeric.min_value > *numeric.max_value) {
      throw std::invalid_argument(
          "numeric_attribute_min: must not exceed numeric_attribute_max");
    }
    if (supplied("numeric_attribute_mode")) {
      const auto mode = parse_attribute_filter_mode(
          field("numeric_attribute_mode"));
      if (!mode) {
        throw std::invalid_argument(
            "numeric_attribute_mode: expected events or traces");
      }
      numeric.mode = *mode;
    }
    if (supplied("numeric_attribute_positive")) {
      numeric.positive = parse_boolean(field("numeric_attribute_positive"),
                                       "numeric_attribute_positive");
    }
    params.filter.numeric_attribute = std::move(numeric);
  }
  if (const auto value = field("rework_activity"); !value.empty()) {
    params.filter.rework_activity = value;
  }
  if (const auto value = field("keep_directly_follows"); !value.empty()) {
    params.filter.keep_directly_follows = parse_activity_pairs(value);
  }
  if (const auto value = field("remove_directly_follows"); !value.empty()) {
    params.filter.remove_directly_follows = parse_activity_pairs(value);
  }
  if (const auto value = field("keep_eventually_follows"); !value.empty()) {
    params.filter.keep_eventually_follows = parse_activity_pairs(value);
  }
  if (const auto value = field("remove_eventually_follows"); !value.empty()) {
    params.filter.remove_eventually_follows = parse_activity_pairs(value);
  }
  const bool trace_patterns_supplied =
      supplied("trace_patterns") || supplied("trace_pattern") ||
      supplied("trace_pattern_positive");
  if (trace_patterns_supplied) {
    const std::string_view pattern_field =
        supplied("trace_patterns") ? "trace_patterns" : "trace_pattern";
    if (!supplied(pattern_field) || field(pattern_field).empty()) {
      throw std::invalid_argument(
          "trace_patterns: at least one pattern is required when trace-pattern filtering is enabled");
    }
    params.filter.trace_patterns = parse_trace_patterns(field(pattern_field));
    if (supplied("trace_pattern_positive")) {
      params.filter.trace_pattern_positive = parse_boolean(
          field("trace_pattern_positive"), "trace_pattern_positive");
    }
  }
  // `admitted_variants_json` lists the variants as a JSON array of string
  // arrays ([["A","B, C"],["D"]]), so activity names may hold commas and
  // semicolons (the Variants list's "Keep only these cases" sends it).
  const bool admitted_variants_json_supplied = supplied("admitted_variants_json");
  if (admitted_variants_json_supplied && supplied("admitted_variants"))
    throw std::invalid_argument("admitted_variants_json: conflicts by presence with admitted_variants");
  const bool admitted_variants_supplied =
      supplied("admitted_variants") || admitted_variants_json_supplied || supplied("admitted_variants_positive");
  if (admitted_variants_json_supplied) {
    params.filter.admitted_variants = parse_admitted_variants_json(field("admitted_variants_json"));
    if (params.filter.admitted_variants.empty())
      throw std::invalid_argument("admitted_variants_json: at least one exact variant is required");
    if (supplied("admitted_variants_positive")) {
      params.filter.admitted_variants_positive = parse_boolean(
          field("admitted_variants_positive"), "admitted_variants_positive");
    }
  } else if (admitted_variants_supplied) {
    if (!supplied("admitted_variants") || field("admitted_variants").empty()) {
      throw std::invalid_argument(
          "admitted_variants: at least one exact variant is required");
    }
    params.filter.admitted_variants =
        parse_admitted_variants(field("admitted_variants"));
    if (supplied("admitted_variants_positive")) {
      params.filter.admitted_variants_positive = parse_boolean(
          field("admitted_variants_positive"), "admitted_variants_positive");
    }
  }
  const auto parse_filter_anchor_occurrence = [&](std::string_view name) {
    const auto value = field(name);
    if (value == "first") return FilterAnchorOccurrence::first;
    if (value == "last") return FilterAnchorOccurrence::last;
    throw std::invalid_argument(std::string(name) + ": expected first or last");
  };
  const bool prefix_supplied = supplied("prefix_activity") ||
                               supplied("prefix_strict") ||
                               supplied("prefix_occurrence");
  if (prefix_supplied) {
    if (!supplied("prefix_activity") || field("prefix_activity").empty())
      throw std::invalid_argument(
          "prefix_activity: required when prefix filtering is enabled");
    params.filter.prefix_activity = field("prefix_activity");
    if (supplied("prefix_strict"))
      params.filter.prefix_strict =
          parse_boolean(field("prefix_strict"), "prefix_strict");
    if (supplied("prefix_occurrence"))
      params.filter.prefix_occurrence =
          parse_filter_anchor_occurrence("prefix_occurrence");
  }
  const bool suffix_supplied = supplied("suffix_activity") ||
                               supplied("suffix_strict") ||
                               supplied("suffix_occurrence");
  if (suffix_supplied) {
    if (!supplied("suffix_activity") || field("suffix_activity").empty())
      throw std::invalid_argument(
          "suffix_activity: required when suffix filtering is enabled");
    params.filter.suffix_activity = field("suffix_activity");
    if (supplied("suffix_strict"))
      params.filter.suffix_strict =
          parse_boolean(field("suffix_strict"), "suffix_strict");
    if (supplied("suffix_occurrence"))
      params.filter.suffix_occurrence =
          parse_filter_anchor_occurrence("suffix_occurrence");
  }
  if (supplied("rework_min_occurrences")) {
    params.filter.rework_min_occurrences = parse_nonnegative_u64(
        field("rework_min_occurrences"), "rework_min_occurrences");
  }
  if (const auto value = field("between_start"); !value.empty()) {
    params.filter.between_start = value;
  }
  if (const auto value = field("between_end"); !value.empty()) {
    params.filter.between_end = value;
  }
  const bool activity_split_supplied =
      supplied("activity_split") || supplied("activity_split_activities") ||
      supplied("activity_split_separator") ||
      supplied("activity_split_cut_mode");
  if (activity_split_supplied) {
    const auto activity_field = supplied("activity_split")
                                    ? std::string_view("activity_split")
                                    : std::string_view("activity_split_activities");
    if (!supplied(activity_field) || field(activity_field).empty()) {
      throw std::invalid_argument(
          "activity_split: at least one activity is required");
    }
    params.filter.activity_split_activities =
        parse_strict_csv(field(activity_field), "activity_split");
    if (supplied("activity_split_separator")) {
      params.filter.activity_split_separator = field("activity_split_separator");
      if (params.filter.activity_split_separator.empty()) {
        throw std::invalid_argument(
            "activity_split_separator: must not be empty");
      }
    }
    if (supplied("activity_split_cut_mode")) {
      const auto mode = field("activity_split_cut_mode");
      if (mode == "this") {
        params.filter.activity_split_cut_mode =
            ActivitySplitCutMode::kThis;
      } else if (mode == "next") {
        params.filter.activity_split_cut_mode =
            ActivitySplitCutMode::kNext;
      } else {
        throw std::invalid_argument(
            "activity_split_cut_mode: expected this or next");
      }
    }
  }
  const bool repetition_value_supplied =
      supplied("repetition_value") || supplied("attribute_value_repetition") ||
      supplied("attr_value_repetition");
  const bool repetition_supplied =
      repetition_value_supplied || supplied("repetition_attribute_key") ||
      supplied("repetition_min") || supplied("repetition_max");
  if (repetition_supplied) {
    std::string_view value_field;
    if (supplied("repetition_value")) {
      value_field = "repetition_value";
    } else if (supplied("attribute_value_repetition")) {
      value_field = "attribute_value_repetition";
    } else if (supplied("attr_value_repetition")) {
      value_field = "attr_value_repetition";
    } else {
      throw std::invalid_argument(
          "repetition_value: required when repetition filtering is enabled");
    }
    params.filter.attribute_value_repetition =
        AttributeValueRepetitionOptions{};
    auto& repetition = *params.filter.attribute_value_repetition;
    repetition.value = field(value_field);
    if (supplied("repetition_attribute_key"))
      repetition.attribute_key = field("repetition_attribute_key");
    if (supplied("repetition_min"))
      repetition.min_repetitions =
          parse_nonnegative_u64(field("repetition_min"), "repetition_min");
    if (supplied("repetition_max"))
      repetition.max_repetitions =
          parse_nonnegative_u64(field("repetition_max"), "repetition_max");
    if (repetition.min_repetitions > repetition.max_repetitions) {
      throw std::invalid_argument(
          "repetition_min: must not exceed repetition_max");
    }
  }
  const bool consecutive_grouping_supplied =
      supplied("consecutive_case_grouping") ||
      supplied("consecutive_case_grouping_type") ||
      supplied("consecutive_case_grouping_activity_key") ||
      supplied("consecutive_grouping");
  if (consecutive_grouping_supplied) {
    params.filter.consecutive_activity_grouping =
        ConsecutiveActivityGroupingOptions{};
    auto& grouping = *params.filter.consecutive_activity_grouping;
    const auto type = supplied("consecutive_case_grouping")
                          ? field("consecutive_case_grouping")
                          : supplied("consecutive_case_grouping_type")
                                ? field("consecutive_case_grouping_type")
                                : supplied("consecutive_grouping")
                                      ? field("consecutive_grouping")
                                      : std::string("first");
    if (type == "first") {
      grouping.filter_type = CaseGroupingFilterType::kFirst;
    } else if (type == "last") {
      grouping.filter_type = CaseGroupingFilterType::kLast;
    } else {
      throw std::invalid_argument(
          "consecutive_case_grouping: expected first or last");
    }
    if (supplied("consecutive_case_grouping_activity_key"))
      grouping.activity_key = field("consecutive_case_grouping_activity_key");
  }
  const bool timestamp_grouping_supplied =
      supplied("timestamp_case_grouping") ||
      supplied("timestamp_case_grouping_type") ||
      supplied("timestamp_case_grouping_activity_key") ||
      supplied("timestamp_case_grouping_timestamp_key") ||
      supplied("timestamp_case_grouping_separator") ||
      supplied("timestamp_grouping");
  if (timestamp_grouping_supplied) {
    params.filter.timestamp_case_grouping = TimestampCaseGroupingOptions{};
    auto& grouping = *params.filter.timestamp_case_grouping;
    const auto type = supplied("timestamp_case_grouping")
                          ? field("timestamp_case_grouping")
                          : supplied("timestamp_case_grouping_type")
                                ? field("timestamp_case_grouping_type")
                                : supplied("timestamp_grouping")
                                      ? field("timestamp_grouping")
                                      : std::string("first");
    if (type == "first") {
      grouping.filter_type = TimestampCaseGroupingType::kFirst;
    } else if (type == "last") {
      grouping.filter_type = TimestampCaseGroupingType::kLast;
    } else if (type == "concat") {
      grouping.filter_type = TimestampCaseGroupingType::kConcat;
    } else {
      throw std::invalid_argument(
          "timestamp_case_grouping: expected first, last, or concat");
    }
    if (supplied("timestamp_case_grouping_activity_key"))
      grouping.activity_key = field("timestamp_case_grouping_activity_key");
    if (supplied("timestamp_case_grouping_timestamp_key"))
      grouping.timestamp_key = field("timestamp_case_grouping_timestamp_key");
    if (supplied("timestamp_case_grouping_separator")) {
      grouping.concat_separator = field("timestamp_case_grouping_separator");
      if (grouping.concat_separator.empty())
        throw std::invalid_argument(
            "timestamp_case_grouping_separator: must not be empty");
    }
  }
  const bool start_activities_supplied =
      supplied("start_activities") || supplied("start_activities_json") ||
      supplied("start_activities_positive");
  if (start_activities_supplied) {
    auto start_values = label_list("start_activities");
    if (!start_values) {
      throw std::invalid_argument(
          "start_activities: required when endpoint polarity is supplied");
    }
    params.filter.start_activities = std::move(*start_values);
    if (supplied("start_activities_positive")) {
      params.filter.start_activities_positive = parse_boolean(
          field("start_activities_positive"), "start_activities_positive");
    }
  }
  const bool end_activities_supplied =
      supplied("end_activities") || supplied("end_activities_json") ||
      supplied("end_activities_positive");
  if (end_activities_supplied) {
    auto end_values = label_list("end_activities");
    if (!end_values) {
      throw std::invalid_argument(
          "end_activities: required when endpoint polarity is supplied");
    }
    params.filter.end_activities = std::move(*end_values);
    if (supplied("end_activities_positive")) {
      params.filter.end_activities_positive = parse_boolean(
          field("end_activities_positive"), "end_activities_positive");
    }
  }
  if (supplied("min_length")) {
    params.filter.min_length =
        parse_nonnegative_size(field("min_length"), "min_length");
  }
  if (supplied("max_length")) {
    params.filter.max_length =
        parse_nonnegative_size(field("max_length"), "max_length");
  }
  if (params.filter.max_length != 0 &&
      params.filter.min_length > params.filter.max_length) {
    throw std::invalid_argument("min_length: must not exceed max_length");
  }
  if (supplied("min_variant_frequency")) {
    params.filter.min_variant_frequency = parse_nonnegative_u64(
        field("min_variant_frequency"), "min_variant_frequency");
  }
  if (supplied("top_variants")) {
    params.filter.top_variants =
        parse_nonnegative_size(field("top_variants"), "top_variants");
  }
  if (supplied("variant_coverage")) {
    params.filter.variant_coverage =
        parse_finite_double(field("variant_coverage"), "variant_coverage");
    if (params.filter.variant_coverage < 0.0 ||
        params.filter.variant_coverage > 1.0)
      throw std::invalid_argument(
          "variant_coverage: expected a number in [0, 1]");
  }
  const bool variant_min_supplied = supplied("variant_min_coverage");
  const bool variant_max_supplied = supplied("variant_max_coverage");
  const bool variant_percentage_supplied = supplied("variant_percentage");
  if (variant_min_supplied) {
    params.filter.variant_min_coverage = parse_finite_double(
        field("variant_min_coverage"), "variant_min_coverage");
    if (*params.filter.variant_min_coverage < 0.0 ||
        *params.filter.variant_min_coverage > 1.0)
      throw std::invalid_argument(
          "variant_min_coverage: expected a number in [0, 1]");
  }
  if (variant_max_supplied) {
    params.filter.variant_max_coverage = parse_finite_double(
        field("variant_max_coverage"), "variant_max_coverage");
    if (*params.filter.variant_max_coverage < 0.0 ||
        *params.filter.variant_max_coverage > 1.0)
      throw std::invalid_argument(
          "variant_max_coverage: expected a number in [0, 1]");
  }
  if (variant_percentage_supplied) {
    params.filter.variant_percentage = parse_finite_double(
        field("variant_percentage"), "variant_percentage");
    if (*params.filter.variant_percentage < 0.0 ||
        *params.filter.variant_percentage > 1.0)
      throw std::invalid_argument(
          "variant_percentage: expected a number in [0, 1]");
  }
  if (params.filter.variant_min_coverage &&
      params.filter.variant_max_coverage &&
      *params.filter.variant_min_coverage >
          *params.filter.variant_max_coverage) {
    throw std::invalid_argument(
        "variant_min_coverage: must not exceed variant_max_coverage");
  }
  if (supplied("noise_threshold")) {
    params.inductive.noise_threshold =
        parse_finite_double(field("noise_threshold"), "noise_threshold");
    if (params.inductive.noise_threshold < 0.0 ||
        params.inductive.noise_threshold > 1.0) {
      throw std::invalid_argument(
          "noise_threshold: expected a number in [0, 1]");
    }
  }
  if (supplied("inductive_variant")) {
    const auto value = field("inductive_variant");
    if (value != "log" && value != "imf" && value != "dfg") {
      throw std::invalid_argument(
          "inductive_variant: expected log, imf, or dfg, got '" + value + "'");
    }
    params.inductive.variant = value == "dfg"
                                   ? InductiveMinerVariant::kDfg
                                   : value == "imf" ? InductiveMinerVariant::kImf
                                                    : InductiveMinerVariant::kLog;
  }
  if (supplied("inductive_disable_strict_sequence_cut")) {
    params.inductive.disable_strict_sequence_cut = parse_boolean(
        field("inductive_disable_strict_sequence_cut"),
        "inductive_disable_strict_sequence_cut");
  }
  if (supplied("inductive_disable_fallthroughs")) {
    params.inductive.disable_fallthroughs = parse_boolean(
        field("inductive_disable_fallthroughs"),
        "inductive_disable_fallthroughs");
  }
  if (supplied("inductive_multiprocessing")) {
    params.inductive.multiprocessing = parse_boolean(
        field("inductive_multiprocessing"), "inductive_multiprocessing");
  }
  if (supplied("inductive_sort_events_by_timestamp")) {
    params.inductive.sort_events_by_timestamp = parse_boolean(
        field("inductive_sort_events_by_timestamp"),
        "inductive_sort_events_by_timestamp");
  }
  const auto parse_inductive_selector = [&](std::string_view name,
                                             std::string& destination) {
    if (!supplied(name)) return;
    destination = selector_name(field(name));
    if (destination.empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty name");
    }
  };
  parse_inductive_selector("inductive_activity_key",
                          params.inductive.activity_key);
  parse_inductive_selector("inductive_timestamp_key",
                          params.inductive.timestamp_key);
  parse_inductive_selector("inductive_case_id_key",
                          params.inductive.case_id_key);
  if (supplied("alpha_variant")) {
    const auto value = trim_text(field("alpha_variant"));
    if (value != "classic" && value != "plus") {
      throw std::invalid_argument("alpha_variant: expected classic or plus, got '" +
                                  value + "'");
    }
    params.alpha.short_loops = value == "plus";
  }
  if (supplied("alpha_activity_attribute")) {
    const auto value = selector_name(field("alpha_activity_attribute"));
    if (value.empty()) {
      throw std::invalid_argument(
          "alpha_activity_attribute: expected a non-empty name");
    }
    params.alpha.activity_attribute = value;
  }
  for (const auto& [name, destination] : {
           std::pair<std::string_view, std::string*>{
               "alpha_case_id_attribute", &params.alpha.case_id_attribute},
           {"alpha_timestamp_attribute", &params.alpha.timestamp_attribute}}) {
    if (!supplied(name)) continue;
    const auto value = selector_name(field(name));
    if (value.empty())
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty name");
    *destination = value;
  }
  if (supplied("alpha_start_timestamp_attribute")) {
    // An explicit empty selector retains the native conventional start-column
    // probe followed by completion-time fallback.
    params.alpha.start_timestamp_attribute =
        selector_name(field("alpha_start_timestamp_attribute"));
  }
  if (supplied("alpha_sort_caseid_required")) {
    params.alpha.sort_caseid_required = parse_boolean(
        field("alpha_sort_caseid_required"), "alpha_sort_caseid_required");
  }
  if (supplied("alpha_sort_timestamp_along_case_id")) {
    params.alpha.sort_timestamp_along_case_id = parse_boolean(
        field("alpha_sort_timestamp_along_case_id"),
        "alpha_sort_timestamp_along_case_id");
  }
  if (supplied("alpha_remove_unconnected")) {
    params.alpha.remove_unconnected = parse_boolean(
        field("alpha_remove_unconnected"), "alpha_remove_unconnected");
  }
  if (supplied("alpha_max_rows_to_materialize")) {
    params.alpha.max_rows_to_materialize = parse_nonnegative_size(
        field("alpha_max_rows_to_materialize"),
        "alpha_max_rows_to_materialize");
  }
  if (const auto value = field("heuristic_variant"); !value.empty()) {
    if (value == "classic")
      params.heuristic.variant = HeuristicMinerVariant::kClassic;
    else if (value == "plusplus")
      params.heuristic.variant = HeuristicMinerVariant::kPlusPlus;
    else
      throw std::invalid_argument(
          "heuristic_variant: expected classic or plusplus, got '" + value +
          "'");
  }
  if (supplied("heuristic_activity_attribute")) {
    const auto value = selector_name(field("heuristic_activity_attribute"));
    if (value.empty())
      throw std::invalid_argument(
          "heuristic_activity_attribute: expected a non-empty name");
    params.heuristic.activity_attribute = value;
  }
  if (supplied("heuristic_case_id_attribute")) {
    const auto value = selector_name(field("heuristic_case_id_attribute"));
    if (value.empty())
      throw std::invalid_argument(
          "heuristic_case_id_attribute: expected a non-empty name");
    params.heuristic.case_id_attribute = value;
  }
  if (supplied("heuristic_timestamp_attribute")) {
    const auto value = selector_name(field("heuristic_timestamp_attribute"));
    if (value.empty())
      throw std::invalid_argument(
          "heuristic_timestamp_attribute: expected a non-empty name");
    params.heuristic.timestamp_attribute = value;
  }
  if (const auto value = field("dependency_threshold"); !value.empty()) {
    params.heuristic.dependency_threshold =
        parse_finite_double(value, "dependency_threshold");
  }
  if (const auto value = field("and_threshold"); !value.empty()) {
    params.heuristic.and_threshold =
        parse_finite_double(value, "and_threshold");
  }
  if (supplied("heuristic_connect_all")) {
    params.heuristic.connect_all = parse_boolean(
        field("heuristic_connect_all"), "heuristic_connect_all");
  }
  if (const auto value = field("min_edge_frequency"); !value.empty()) {
    params.heuristic.min_frequency =
        parse_nonnegative_size(value, "min_edge_frequency");
  }
  if (const auto value = field("heuristic_min_activity_count"); !value.empty()) {
    params.heuristic.min_activity_count =
        parse_nonnegative_size(value, "heuristic_min_activity_count");
  }
  if (supplied("heuristic_plusplus_min_activity_count")) {
    params.heuristic.plusplus_min_activity_count = parse_ieee_double(
        field("heuristic_plusplus_min_activity_count"),
        "heuristic_plusplus_min_activity_count");
  }
  if (supplied("heuristic_plusplus_min_frequency")) {
    params.heuristic.plusplus_min_frequency = parse_ieee_double(
        field("heuristic_plusplus_min_frequency"),
        "heuristic_plusplus_min_frequency");
  }
  if (const auto value = field("heuristic_decoration"); !value.empty()) {
    if (value == "frequency")
      params.heuristic.decoration = HeuristicNetDecoration::kFrequency;
    else if (value == "performance")
      params.heuristic.decoration = HeuristicNetDecoration::kPerformance;
    else
      throw std::invalid_argument(
          "heuristic_decoration: expected frequency or performance, got '" +
          value + "'");
  }
  if (supplied("heuristic_plusplus_decoration_selector")) {
    params.heuristic.plusplus_decoration_selector =
        field("heuristic_plusplus_decoration_selector");
  }
  if (supplied("heuristic_plusplus_decoration_value")) {
    params.heuristic.plusplus_decoration_value =
        HeuristicDecorationValueParser(
            field("heuristic_plusplus_decoration_value")).parse();
  }
  if (const auto value = field("heuristic_start_timestamp_attribute");
      !value.empty()) {
    params.heuristic.start_timestamp_attribute = value;
  }
  if (supplied("heuristic_business_hours")) {
    params.heuristic.use_business_hours = parse_boolean(
        field("heuristic_business_hours"), "heuristic_business_hours");
  }
  if (supplied("heuristic_business_hour_slots")) {
    const auto value = trim_text(field("heuristic_business_hour_slots"));
    params.heuristic.business_hour_slots_explicit = true;
    if (value.empty() || value == "none") {
      params.heuristic.business_hour_slots.clear();
    } else {
      params.heuristic.business_hour_slots = parse_business_hour_slots(
          value, "heuristic_business_hour_slots");
    }
  }
  if (const auto value = field("heuristic_lifecycle_instance_attribute");
      !value.empty()) {
    params.heuristic.lifecycle_instance_attribute = value;
  }
  if (const auto value =
          field("heuristic_dfg_pre_cleaning_noise_threshold");
      !value.empty()) {
    params.heuristic.dfg_pre_cleaning_noise_threshold = parse_finite_double(
        value, "heuristic_dfg_pre_cleaning_noise_threshold");
  }
  if (const auto value = field("heuristic_loop_length_two_threshold");
      !value.empty()) {
    params.heuristic.loop_length_two_threshold =
        parse_finite_double(value, "heuristic_loop_length_two_threshold");
  }
  if (const auto value = field("heuristic_keep_once_per_case");
      !value.empty()) {
    params.heuristic.keep_once_per_case =
        parse_boolean(value, "heuristic_keep_once_per_case");
  }
  if (const auto value = field("heuristic_most_common_paths");
      !value.empty()) {
    for (const auto& pair : parse_activity_pairs(value)) {
      params.heuristic.most_common_paths.emplace(pair.predecessor,
                                                 pair.successor);
    }
  }
  if (const auto value = field("heuristic_performance_aggregation");
      !value.empty()) {
    if (value == "mean")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kMean;
    else if (value == "median")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kMedian;
    else if (value == "min")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kMinimum;
    else if (value == "max")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kMaximum;
    else if (value == "stdev")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kStandardDeviation;
    else if (value == "sum")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kSum;
    else if (value == "raw_values")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kRawValues;
    else if (value == "all")
      params.heuristic.performance_aggregation =
          HeuristicPerformanceAggregation::kAll;
    else
      throw std::invalid_argument(
          "heuristic_performance_aggregation: expected mean, median, min, "
          "max, stdev, sum, raw_values, or all, got '" +
          value + "'");
  }

  const auto required_powl_scalar = [&](std::string_view name) {
    const auto value = trim_text(field(name));
    if (value.empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty value");
    }
    return value;
  };
  if (supplied("powl_variant")) {
    const auto value = required_powl_scalar("powl_variant");
    if (value == "tree")
      params.powl.variant = PowlDiscoveryVariant::kTree;
    else if (value == "brute_force")
      params.powl.variant = PowlDiscoveryVariant::kBruteForce;
    else if (value == "maximal")
      params.powl.variant = PowlDiscoveryVariant::kMaximal;
    else if (value == "dynamic_clustering")
      params.powl.variant = PowlDiscoveryVariant::kDynamicClustering;
    else if (value == "dynamic_clustering_plain")
      params.powl.variant = PowlDiscoveryVariant::kDynamicClusteringPlain;
    else
      throw std::invalid_argument(
          "powl_variant: expected tree, brute_force, maximal, "
          "dynamic_clustering, or dynamic_clustering_plain, got '" +
          value + "'");
  }
  if (supplied("powl_filtering_type")) {
    const auto value = required_powl_scalar("powl_filtering_type");
    if (value == "decreasing_factor")
      params.powl.filtering_type = PowlFilteringType::kDecreasingFactor;
    else if (value == "dynamic")
      params.powl.filtering_type = PowlFilteringType::kDynamic;
    else
      throw std::invalid_argument(
          "powl_filtering_type: expected decreasing_factor or dynamic, got '" +
          value + "'");
  }
  if (supplied("powl_filtering_threshold")) {
    const auto value = required_powl_scalar("powl_filtering_threshold");
    params.powl.filtering_threshold =
        parse_finite_double(value, "powl_filtering_threshold");
    if (params.powl.filtering_threshold < 0.0 ||
        params.powl.filtering_threshold >= 1.0) {
      throw std::invalid_argument(
          "powl_filtering_threshold: expected 0 <= value < 1");
    }
  }
  if (supplied("powl_order_frequency_ratio")) {
    const auto value = required_powl_scalar("powl_order_frequency_ratio");
    params.powl.order_frequency_ratio =
        parse_finite_double(value, "powl_order_frequency_ratio");
    if (params.powl.order_frequency_ratio <= 0.5 ||
        params.powl.order_frequency_ratio > 1.0) {
      throw std::invalid_argument(
          "powl_order_frequency_ratio: expected 0.5 < value <= 1");
    }
  }
  if (supplied("powl_brute_force_activity_limit")) {
    const auto value =
        required_powl_scalar("powl_brute_force_activity_limit");
    params.powl.brute_force_activity_limit =
        parse_nonnegative_size(value, "powl_brute_force_activity_limit");
  }
  const auto parse_powl_selector = [&](std::string_view name,
                                       std::string& destination) {
    if (!supplied(name)) return;
    destination = selector_name(field(name));
    if (destination.empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty name");
    }
  };
  parse_powl_selector("powl_activity_key", params.powl.activity_key);
  parse_powl_selector("powl_timestamp_key", params.powl.timestamp_key);
  parse_powl_selector("powl_case_id_key", params.powl.case_id_key);

  for (const auto [name, target] : {
           std::pair<std::string_view, std::string*>{
               "temporal_activity_attribute",
               &params.temporal_profile.activity_attribute},
           std::pair<std::string_view, std::string*>{
               "temporal_case_id_attribute",
               &params.temporal_profile.case_id_attribute},
           std::pair<std::string_view, std::string*>{
               "temporal_source_timestamp_attribute",
               &params.temporal_profile.source_timestamp_attribute},
           std::pair<std::string_view, std::string*>{
               "temporal_target_timestamp_attribute",
               &params.temporal_profile.target_timestamp_attribute}}) {
    if (!supplied(name)) continue;
    *target = selector_name(field(name));
    if (target->empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty attribute name");
    }
  }
  if (supplied("temporal_business_hours")) {
    params.temporal_profile.use_business_hours = parse_boolean(
        field("temporal_business_hours"), "temporal_business_hours");
  }
  if (supplied("temporal_business_hour_slots")) {
    const auto value = trim_text(field("temporal_business_hour_slots"));
    params.temporal_profile.business_hour_slots_explicit = true;
    if (value.empty() || value == "none") {
      params.temporal_profile.business_hour_slots.clear();
    } else {
      params.temporal_profile.business_hour_slots = parse_business_hour_slots(
          value, "temporal_business_hour_slots");
    }
  }
  if (supplied("temporal_strict_attributes")) {
    params.temporal_profile.strict_attributes = parse_boolean(
        field("temporal_strict_attributes"), "temporal_strict_attributes");
  }
  if (supplied("temporal_zeta")) {
    params.temporal_profile.zeta =
        parse_temporal_zeta(field("temporal_zeta"), "temporal_zeta");
  }

  if (const auto value = field("transition_view"); !value.empty()) {
    if (value == "sequence") params.transition_system.view = TransitionView::kSequence;
    else if (value == "set") params.transition_system.view = TransitionView::kSet;
    else if (value == "multiset") params.transition_system.view = TransitionView::kMultiset;
    else throw std::invalid_argument("transition_view: expected sequence, set, or multiset, got '" + value + "'");
  }
  if (const auto value = field("transition_direction"); !value.empty()) {
    if (value == "forward") params.transition_system.direction = TransitionDirection::kForward;
    else if (value == "backward") params.transition_system.direction = TransitionDirection::kBackward;
    else throw std::invalid_argument("transition_direction: expected forward or backward, got '" + value + "'");
  }
  if (const auto value = field("transition_window"); !value.empty()) {
    params.transition_system.window = parse_transition_window(value);
  }
  if (const auto value = field("transition_include_data"); !value.empty()) {
    params.transition_system.include_data =
        parse_boolean(value, "transition_include_data");
  }
  for (const auto [name, target] : {
           std::pair<std::string_view, std::string*>{
               "transition_activity_attribute",
               &params.transition_system.activity_attribute},
           std::pair<std::string_view, std::string*>{
               "transition_case_id_attribute",
               &params.transition_system.case_id_attribute}}) {
    if (!supplied(name)) continue;
    *target = selector_name(field(name));
    if (target->empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty attribute name");
    }
  }

  params.token_replay = parse_token_replay_params(field, present);
  params.token_replay_activity_attribute_supplied =
      supplied("token_replay_activity_attribute");

  if (const auto value = field("log_skeleton_noise_threshold");
      !value.empty()) {
    params.log_skeleton.noise_threshold =
        parse_finite_double(value, "log_skeleton_noise_threshold");
    if (params.log_skeleton.noise_threshold < 0.0 ||
        params.log_skeleton.noise_threshold > 1.0) {
      throw std::invalid_argument(
          "log_skeleton_noise_threshold: expected 0 <= value <= 1");
    }
  }
  if (const auto value = field("log_skeleton_constraints");
      supplied("log_skeleton_constraints")) {
    const auto parts = split_csv(value);
    static constexpr std::string_view allowed[] = {
        "equivalence", "always_after", "always_before", "never_together",
        "directly_follows", "activ_freq"};
    std::vector<std::string> constraints;
    for (const auto& part : parts) {
      if (std::find(std::begin(allowed), std::end(allowed), part) ==
          std::end(allowed)) {
        throw std::invalid_argument(
            "log_skeleton_constraints: unknown constraint '" + part + "'");
      }
      constraints.push_back(part);
    }
    std::sort(constraints.begin(), constraints.end());
    constraints.erase(std::unique(constraints.begin(), constraints.end()),
                      constraints.end());
    params.log_skeleton.considered_constraints = std::move(constraints);
    params.log_skeleton.considered_constraints_present = true;
  }

  const auto parse_selector = [&](std::string_view field_name,
                                  std::string& destination) {
    if (!supplied(field_name)) return;
    destination = selector_name(field(field_name));
    if (destination.empty()) {
      throw std::invalid_argument(std::string(field_name) +
                                  ": expected a non-empty attribute name");
    }
  };
  parse_selector("log_skeleton_activity_attribute",
                 params.log_skeleton.activity_key);
  parse_selector("declare_activity_attribute",
                 params.declare_options.activity_key);
  params.declare_conformance_options.activity_key =
      params.declare_options.activity_key;

  // Exact vectors share the established NativeString JSON codec. Presence,
  // including an explicit [], is independent of the legacy comma grammar.
  const auto literal_discovery_vector = [&](std::string_view exact,
                                             std::string_view legacy)
      -> std::optional<std::vector<std::string>> {
    if (!supplied(exact)) return std::nullopt;
    if (supplied(legacy)) {
      throw std::invalid_argument(std::string(exact) +
                                  ": cannot combine with " + std::string(legacy));
    }
    try {
      return parse_literal_string_vector_json(field(exact));
    } catch (const std::invalid_argument& error) {
      throw std::invalid_argument(std::string(exact) + ": " + error.what());
    }
  };
  if (auto activities = literal_discovery_vector(
          "declare_considered_activities_json", "declare_considered_activities")) {
    params.declare_options.considered_activities = std::move(*activities);
  } else if (const auto value = field("declare_considered_activities");
             supplied("declare_considered_activities")) {
    params.declare_options.considered_activities = split_csv(value);
  }
  if (const auto value = field("declare_allowed_templates");
      present ? present("declare_allowed_templates") : !value.empty()) {
    static constexpr std::string_view allowed[] = {
        kDeclareExistence, kDeclareExactlyOne, kDeclareInit,
        kDeclareRespondedExistence, kDeclareResponse, kDeclarePrecedence,
        kDeclareSuccession, kDeclareAltResponse, kDeclareAltPrecedence,
        kDeclareAltSuccession, kDeclareChainResponse, kDeclareChainPrecedence,
        kDeclareChainSuccession, kDeclareAbsence, kDeclareCoexistence,
        kDeclareNonCoexistence, kDeclareNonSuccession,
        kDeclareNonChainSuccession};
    auto templates = split_csv(value);
    for (const auto& name : templates) {
      if (std::find(std::begin(allowed), std::end(allowed), name) ==
          std::end(allowed)) {
        throw std::invalid_argument(
            "declare_allowed_templates: unknown template '" + name + "'");
      }
    }
    std::sort(templates.begin(), templates.end());
    templates.erase(std::unique(templates.begin(), templates.end()),
                    templates.end());
    params.declare_options.allowed_templates = std::move(templates);
  }
  const auto parse_declare_ratio = [&](std::string_view field_name,
                                       double& destination,
                                       bool& has_value) {
    const auto value = field(field_name);
    if (value.empty()) return;
    // Any finite ratio, as the reference takes it: a value outside [0, 1]
    // only changes which rules pass.
    destination = parse_python_finite_float(value, field_name);
    has_value = true;
  };
  parse_declare_ratio("declare_min_support_ratio",
                      params.declare_options.min_support_ratio,
                      params.declare_options.has_min_support_ratio);
  parse_declare_ratio("declare_min_confidence_ratio",
                      params.declare_options.min_confidence_ratio,
                      params.declare_options.has_min_confidence_ratio);
  if (const auto value = field("declare_auto_selection_multiplier");
      !value.empty()) {
    params.declare_options.auto_selection_multiplier =
        parse_python_finite_float(value, "declare_auto_selection_multiplier");
  }

  const auto parse_footprints_set =
      [&](std::string_view field_name,
          const std::set<std::string>& allowed,
          std::set<std::string>& destination) {
        const auto value = field(field_name);
        const bool supplied = present ? present(field_name) : !value.empty();
        if (!supplied) return;
        const auto parts = split_csv(value);
        if (parts.empty()) {
          throw std::invalid_argument(std::string(field_name) +
                                      ": expected a non-empty list");
        }
        std::set<std::string> parsed;
        for (const auto& part : parts) {
          if (!allowed.contains(part)) {
            throw std::invalid_argument(std::string(field_name) +
                                        ": unknown variant '" + part + "'");
          }
          parsed.insert(part);
        }
        destination = std::move(parsed);
      };
  parse_footprints_set(
      "footprints_discovery_variants",
      {"entire_event_log", "entire_dataframe", "polars_lazyframes",
       "trace_by_trace", "dfg", "process_tree", "powl",
       "petri_reach_graph"},
      params.footprints.discovery_variants);
  if (const auto value = field("footprints_model");
      present ? present("footprints_model") : !value.empty()) {
    static const std::set<std::string> allowed = {
        "process_tree", "powl", "inductive", "alpha", "heuristic", "dfg"};
    if (!allowed.contains(value)) {
      throw std::invalid_argument("footprints_model: unknown model '" + value +
                                  "'");
    }
    params.footprints.model = value;
  }
  parse_footprints_set("footprints_conformance_variants",
                       {"log_model", "log_extensive", "trace_extensive"},
                       params.footprints.conformance_variants);
  if (const auto value = field("footprints_strict");
      present ? present("footprints_strict") : !value.empty()) {
    params.footprints.strict = parse_boolean(value, "footprints_strict");
  }
  if (const auto value = field("footprints_enable_act_always_executed");
      present ? present("footprints_enable_act_always_executed")
              : !value.empty()) {
    params.footprints.enable_act_always_executed = parse_boolean(
        value, "footprints_enable_act_always_executed");
  }
  const auto parse_footprints_selector = [&](std::string_view field_name,
                                             std::string& destination) {
    if (!supplied(field_name)) return;
    destination = selector_name(field(field_name));
    if (destination.empty()) {
      throw std::invalid_argument(std::string(field_name) +
                                  ": expected a non-empty selector");
    }
  };
  parse_footprints_selector("footprints_activity_attribute",
                            params.footprints.activity_attribute);
  parse_footprints_selector("footprints_case_id_attribute",
                            params.footprints.case_id_attribute);
  parse_footprints_selector("footprints_timestamp_attribute",
                            params.footprints.timestamp_attribute);
  if (supplied("footprints_index_attribute")) {
    params.footprints.index_attribute =
        selector_name(field("footprints_index_attribute"));
  }
  if (supplied("footprints_start_timestamp_attribute")) {
    const auto value = selector_name(field("footprints_start_timestamp_attribute"));
    if (value.empty()) {
      params.footprints.start_timestamp_attribute.reset();
    } else {
      params.footprints.start_timestamp_attribute = value;
    }
  }
  if (supplied("footprints_sort_required")) {
    params.footprints.sort_required = parse_boolean(
        field("footprints_sort_required"), "footprints_sort_required");
  }
  if (supplied("footprints_initial_marking")) {
    params.footprints.initial_marking = parse_uint64_marking(
        field("footprints_initial_marking"), "footprints_initial_marking");
  }
  if (params.footprints.model == "dfg" &&
      params.footprints.discovery_variants.contains("petri_reach_graph")) {
    throw std::invalid_argument(
        "footprints_model=dfg cannot be combined with "
        "petri_reach_graph discovery");
  }

  const auto parse_dfg_variants =
      [&](std::string_view field_name,
          const std::vector<std::string>& catalog,
          std::vector<std::string>& destination) {
        const auto value = field(field_name);
        const bool supplied = present ? present(field_name) : !value.empty();
        if (!supplied) return;
        const auto requested = split_csv(value);
        if (requested.empty()) {
          throw std::invalid_argument(std::string(field_name) +
                                      ": expected a non-empty list");
        }
        for (const auto& name : requested) {
          if (std::find(catalog.begin(), catalog.end(), name) ==
              catalog.end()) {
            throw std::invalid_argument(std::string(field_name) +
                                        ": unknown variant '" + name + "'");
          }
        }
        destination.clear();
        for (const auto& name : catalog) {
          if (std::find(requested.begin(), requested.end(), name) !=
              requested.end()) {
            destination.push_back(name);
          }
        }
      };
  parse_dfg_variants(
      "dfg_statistical_variants",
      {"native", "frequency", "frequency_greedy", "frequency_triples",
       "performance", "performance_greedy", "case_attributes", "clean",
       "clean_polars", "clean_time"},
      params.dfg_statistical_variants);
  parse_dfg_variants("dfg_causal_variants", {"alpha", "heuristic"},
                     params.dfg_causal_variants);
  if (const auto value = field("dfg_window");
      present ? present("dfg_window") : !value.empty()) {
    params.dfg_statistics.window = parse_nonnegative_size(value, "dfg_window");
  }
  if (const auto value = field("dfg_keep_once_per_case");
      present ? present("dfg_keep_once_per_case") : !value.empty()) {
    params.dfg_statistics.keep_once_per_case =
        parse_boolean(value, "dfg_keep_once_per_case");
  }
  if (const auto value = field("dfg_activity_attribute");
      present ? present("dfg_activity_attribute") : !value.empty()) {
    if (value.empty()) {
      throw std::invalid_argument(
          "dfg_activity_attribute: must not be empty when supplied");
    }
    params.dfg_statistics.activity_attribute = value;
  }
  if (const auto value = field("dfg_timestamp_attribute");
      present ? present("dfg_timestamp_attribute") : !value.empty()) {
    if (value.empty()) {
      throw std::invalid_argument(
          "dfg_timestamp_attribute: must not be empty when supplied");
    }
    params.dfg_statistics.timestamp_attribute = value;
  }
  std::string table_aggregation_key;  // round IQ
  if (const auto value = field("dfg_performance_aggregation");
      present ? present("dfg_performance_aggregation") : !value.empty()) {
    if (value == "mean")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kMean;
    else if (value == "median")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kMedian;
    else if (value == "min")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kMinimum;
    else if (value == "max")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kMaximum;
    else if (value == "stdev")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kStandardDeviation;
    else if (value == "sum")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kSum;
    else if (value == "raw_values")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kRawValues;
    else if (value == "all")
      params.dfg_statistics.performance_aggregation =
          DfgPerformanceAggregation::kAll;
    else if (is_table_aggregation_key(value))
      // Round IQ: the DFG table hands any name to the backend's groupby
      // (checked below, where the table's own fields are known).
      table_aggregation_key = value;
    else
      throw std::invalid_argument(
          "dfg_performance_aggregation: expected mean, median, min, max, "
          "stdev, sum, raw_values, or all, got '" +
          value + "'");
  }
  if (const auto value = field("dfg_start_timestamp_attribute");
      present ? present("dfg_start_timestamp_attribute") : !value.empty()) {
    params.dfg_statistics.start_timestamp_attribute = value;
  }
  if (const auto value = field("dfg_business_hours");
      present ? present("dfg_business_hours") : !value.empty()) {
    params.dfg_statistics.use_business_hours =
        parse_boolean(value, "dfg_business_hours");
  }
  if (const auto value = field("dfg_business_hour_slots");
      present ? present("dfg_business_hour_slots") : !value.empty()) {
    params.dfg_statistics.business_hour_slots_explicit = true;
    if (value.empty() || value == "none") {
      // An explicitly supplied empty schedule is different from an omitted
      // schedule: the former disables all business-time contribution.
      params.dfg_statistics.business_hour_slots.clear();
    } else {
      params.dfg_statistics.business_hour_slots =
          parse_business_hour_slots(value, "dfg_business_hour_slots");
    }
  }
  if (auto attributes = literal_discovery_vector(
          "dfg_case_attributes_json", "dfg_case_attributes")) {
    params.dfg_statistics.case_attributes = std::move(*attributes);
  } else if (const auto value = field("dfg_case_attributes");
             supplied("dfg_case_attributes")) {
    auto attributes = split_csv(value);
    std::sort(attributes.begin(), attributes.end());
    attributes.erase(std::unique(attributes.begin(), attributes.end()),
                     attributes.end());
    params.dfg_statistics.case_attributes = std::move(attributes);
  }
  if (const auto value = field("dfg_return_node_attributes");
      present ? present("dfg_return_node_attributes") : !value.empty()) {
    params.dfg_statistics.return_node_attributes =
        parse_boolean(value, "dfg_return_node_attributes");
  }

  // The dataframe-backed DFG surface shares the ordinary activity,
  // timestamp, interval, window, retention, business-time, and aggregation
  // selectors above. Keep its object separate so old statistical requests do
  // not acquire new defaults or side effects.
  params.dfg_table_options.activity_attribute =
      params.dfg_statistics.activity_attribute;
  params.dfg_table_options.timestamp_attribute =
      params.dfg_statistics.timestamp_attribute;
  params.dfg_table_options.window = params.dfg_statistics.window;
  params.dfg_table_options.keep_once_per_case =
      params.dfg_statistics.keep_once_per_case;
  params.dfg_table_options.performance_aggregation =
      params.dfg_statistics.performance_aggregation;
  params.dfg_table_options.business_hours =
      params.dfg_statistics.use_business_hours;
  if (params.dfg_statistics.business_hour_slots_explicit) {
    params.dfg_table_options.business_hour_slots =
        params.dfg_statistics.business_hour_slots;
  }
  if (present ? present("dfg_start_timestamp_attribute")
              : !field("dfg_start_timestamp_attribute").empty()) {
    params.dfg_table_options.start_timestamp_attribute =
        params.dfg_statistics.start_timestamp_attribute;
  }

  const auto table_supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto table_value = [&](std::string_view name) {
    return field(name);
  };
  const bool table_specific_supplied =
      table_supplied("dfg_operation") || table_supplied("dfg_measure") ||
      table_supplied("dfg_backend") ||
      table_supplied("dfg_target_activity_attribute") ||
      table_supplied("dfg_cost_attribute") ||
      table_supplied("dfg_case_id_attribute") ||
      table_supplied("dfg_sort_caseid_required") ||
      table_supplied("dfg_sort_timestamp_along_case_id") ||
      table_supplied("dfg_reduce_columns") || table_supplied("dfg_workcalendar") ||
      table_supplied("dfg_event_index_attribute") ||
      table_supplied("dfg_max_start_column") ||
      table_supplied("dfg_min_complete_column") ||
      table_supplied("dfg_overlap_column") || table_supplied("dfg_strict") ||
      table_supplied("dfg_keep_first_following");
  params.dfg_dataframe_requested = table_specific_supplied;
  if (!table_aggregation_key.empty()) {
    // Round IR: the DFG performance variant takes the names too, as
    // pm4py.discover_performance_dfg does (dfg_variants.cpp).
    if (table_specific_supplied)
      params.dfg_table_options.aggregation_key = table_aggregation_key;
    else
      params.dfg_statistics.aggregation_key = table_aggregation_key;
  }

  if (table_supplied("dfg_operation")) {
    const auto value = table_value("dfg_operation");
    if (value == "graph") {
      params.dfg_operation = DfgTableOperation::kGraph;
    } else if (value == "partial_order") {
      params.dfg_operation = DfgTableOperation::kPartialOrder;
    } else if (value == "concurrent_events") {
      params.dfg_operation = DfgTableOperation::kConcurrentEvents;
    } else {
      throw std::invalid_argument(
          "dfg_operation: expected graph, partial_order, or concurrent_events");
    }
  }
  if (table_supplied("dfg_measure")) {
    const auto value = table_value("dfg_measure");
    if (value == "frequency") {
      params.dfg_table_options.measure = DfgTableMeasure::kFrequency;
    } else if (value == "performance") {
      params.dfg_table_options.measure = DfgTableMeasure::kPerformance;
    } else if (value == "both") {
      params.dfg_table_options.measure = DfgTableMeasure::kBoth;
    } else if (value == "cost") {
      params.dfg_table_options.measure = DfgTableMeasure::kCost;
    } else {
      throw std::invalid_argument(
          "dfg_measure: expected frequency, performance, both, or cost");
    }
  }
  if (table_supplied("dfg_backend")) {
    const auto value = table_value("dfg_backend");
    if (value == "pandas") {
      params.dfg_backend = DfgTableBackend::kPandas;
    } else if (value == "polars") {
      params.dfg_backend = DfgTableBackend::kPolars;
    } else {
      throw std::invalid_argument("dfg_backend: expected pandas or polars");
    }
  }
  const auto table_selector = [&](std::string_view name, std::string& target,
                                  bool allow_empty = false) {
    if (!table_supplied(name)) return;
    target = table_value(name);
    if (!allow_empty && target.empty()) {
      throw std::invalid_argument(std::string(name) +
                                  ": must not be empty when supplied");
    }
  };
  table_selector("dfg_target_activity_attribute",
                 params.dfg_table_options.target_activity_attribute, true);
  if (table_supplied("dfg_cost_attribute")) {
    const auto value = table_value("dfg_cost_attribute");
    if (value.empty())
      throw std::invalid_argument(
          "dfg_cost_attribute: must not be empty when supplied");
    params.dfg_table_options.cost_attribute = value;
  }
  if (params.dfg_table_options.measure == DfgTableMeasure::kCost &&
      !params.dfg_table_options.cost_attribute) {
    throw std::invalid_argument(
        "dfg_cost_attribute: required when dfg_measure=cost");
  }
  table_selector("dfg_case_id_attribute",
                 params.dfg_table_options.case_id_attribute);
  table_selector("dfg_event_index_attribute",
                 params.dfg_table_options.event_index_attribute);
  table_selector("dfg_max_start_column",
                 params.dfg_table_options.max_start_column);
  table_selector("dfg_min_complete_column",
                 params.dfg_table_options.min_complete_column);
  table_selector("dfg_overlap_column", params.dfg_table_options.overlap_column);
  if (table_supplied("dfg_sort_caseid_required")) {
    params.dfg_table_options.sort_caseid_required = parse_boolean(
        table_value("dfg_sort_caseid_required"), "dfg_sort_caseid_required");
  }
  if (table_supplied("dfg_sort_timestamp_along_case_id")) {
    params.dfg_table_options.sort_timestamp_along_case_id = parse_boolean(
        table_value("dfg_sort_timestamp_along_case_id"),
        "dfg_sort_timestamp_along_case_id");
  }
  if (table_supplied("dfg_reduce_columns")) {
    params.dfg_table_options.reduce_columns =
        parse_boolean(table_value("dfg_reduce_columns"), "dfg_reduce_columns");
  }
  if (table_supplied("dfg_strict")) {
    params.dfg_table_options.strict =
        parse_boolean(table_value("dfg_strict"), "dfg_strict");
  }
  if (table_supplied("dfg_keep_first_following")) {
    params.dfg_table_options.keep_first_following = parse_boolean(
        table_value("dfg_keep_first_following"), "dfg_keep_first_following");
  }
  if (table_supplied("dfg_workcalendar")) {
    const auto value = table_value("dfg_workcalendar");
    if (value.empty())
      throw std::invalid_argument(
          "dfg_workcalendar: must not be empty when supplied");
    params.dfg_table_options.workcalendar = std::any(value);
  }

  // Correlation miner variants are deliberately opt-in. Keep a canonical
  // catalog order and deduplicate aliases/repeated selections so callers can
  // execute each requested variant exactly once.
  const auto parse_correlation_variants = [&]() {
    constexpr std::string_view field_name = "correlation_variants";
    const auto value = field(field_name);
    const bool supplied = present ? present(field_name) : !value.empty();
    if (!supplied) return;
    static const std::vector<std::string> catalog = {
        "classic", "classic_split", "trace_based"};
    const auto requested = split_csv(value);
    if (requested.empty()) {
      throw std::invalid_argument("correlation_variants: expected a non-empty list");
    }
    for (const auto& name : requested) {
      if (std::find(catalog.begin(), catalog.end(), name) == catalog.end()) {
        throw std::invalid_argument("correlation_variants: unknown variant '" +
                                    name + "'");
      }
    }
    params.correlation_variants.clear();
    for (const auto& name : catalog) {
      if (std::find(requested.begin(), requested.end(), name) !=
          requested.end()) {
        params.correlation_variants.push_back(name);
      }
    }
  };
  parse_correlation_variants();
  // Correlation selectors are presence-aware.  The activity, completion, and
  // case-id selectors are required names whenever supplied; an empty start
  // selector is the one intentional exception and means "use completion".
  // Keeping this validation here makes multipart and query requests obey the
  // same contract before an input adapter is invoked.
  const auto parse_correlation_selector = [&](std::string_view field_name,
                                              std::string& destination,
                                              bool allow_empty) {
    const auto value = field(field_name);
    if (!(present ? present(field_name) : !value.empty())) return;
    destination = selector_name(value);
    if (!allow_empty && destination.empty()) {
      throw std::invalid_argument(std::string(field_name) +
                                  ": expected a non-empty attribute name");
    }
  };
  parse_correlation_selector("correlation_activity_attribute",
                            params.correlation.activity_attribute, false);
  parse_correlation_selector("correlation_timestamp_attribute",
                            params.correlation.timestamp_attribute, false);
  parse_correlation_selector("correlation_start_timestamp_attribute",
                            params.correlation.start_timestamp_attribute, true);
  parse_correlation_selector("correlation_case_id_attribute",
                            params.correlation.case_id_attribute, false);
  if (const auto value = field("correlation_exact_time_matching");
      present ? present("correlation_exact_time_matching") : !value.empty()) {
    params.correlation.exact_time_matching =
        parse_boolean(value, "correlation_exact_time_matching");
  }
  if (const auto value = field("correlation_sample_size");
      present ? present("correlation_sample_size") : !value.empty()) {
    params.correlation.sample_size =
        parse_positive_size(value, "correlation_sample_size");
  }

  // Performance spectrum and batch discovery are opt-in.  Unlike the legacy
  // list fields, an explicitly supplied empty spectrum pattern is invalid so
  // clients cannot accidentally request an unusable analysis.
  {
    const auto value = field("spectrum_activities");
    const bool activities_supplied =
        present ? present("spectrum_activities") : !value.empty();
    if (activities_supplied) {
      params.spectrum_activities =
          parse_strict_csv(value, "spectrum_activities");
      if (params.spectrum_activities.size() < 2) {
        throw std::invalid_argument(
            "spectrum_activities: expected at least two activities");
      }
    }
  }
  const auto spectrum_supplied = [&]() {
    return present ? present("spectrum_activities")
                   : !field("spectrum_activities").empty();
  };
  const auto spectrum_option_supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  for (const auto name : {std::string_view{"spectrum_variant"},
                          std::string_view{"spectrum_sample_size"},
                          std::string_view{"spectrum_sort_log"},
                          std::string_view{"spectrum_activity_key"},
                          std::string_view{"spectrum_timestamp_key"},
                          std::string_view{"spectrum_case_id_key"}}) {
    if (spectrum_option_supplied(name) && !spectrum_supplied()) {
      throw std::invalid_argument(std::string(name) +
                                  ": requires spectrum_activities");
    }
  }
  if (const auto value = field("spectrum_variant");
      present ? present("spectrum_variant") : !value.empty()) {
    if (value == "connected" || value == "CONNECTED") {
      params.spectrum.variant = PerformanceSpectrumVariant::kConnected;
    } else if (value == "disconnected" || value == "DISCONNECTED") {
      params.spectrum.variant = PerformanceSpectrumVariant::kDisconnected;
    } else if (value == "dataframe" || value == "DATAFRAME") {
      params.spectrum.variant = PerformanceSpectrumVariant::kDataframe;
    } else if (value == "log" || value == "LOG") {
      params.spectrum.variant = PerformanceSpectrumVariant::kLog;
    } else if (value == "dataframe_disconnected" ||
               value == "DATAFRAME_DISCONNECTED") {
      params.spectrum.variant = PerformanceSpectrumVariant::kDataframeDisconnected;
    } else if (value == "log_disconnected" ||
               value == "LOG_DISCONNECTED") {
      params.spectrum.variant = PerformanceSpectrumVariant::kLogDisconnected;
    } else if (value == "lazyframe" || value == "LAZYFRAME") {
      params.spectrum.variant = PerformanceSpectrumVariant::kLazyframe;
    } else if (value == "lazyframe_disconnected" ||
               value == "LAZYFRAME_DISCONNECTED") {
      params.spectrum.variant =
          PerformanceSpectrumVariant::kLazyframeDisconnected;
    } else {
      throw std::invalid_argument(
          "spectrum_variant: expected connected, disconnected, dataframe, log, dataframe_disconnected, log_disconnected, lazyframe, or lazyframe_disconnected, got '" +
          value + "'");
    }
  }
  if (const auto value = field("spectrum_sample_size");
      present ? present("spectrum_sample_size") : !value.empty()) {
    params.spectrum.sample_size =
        parse_nonnegative_size(value, "spectrum_sample_size");
  }
  if (const auto value = field("spectrum_sort_log");
      present ? present("spectrum_sort_log") : !value.empty()) {
    params.spectrum.sort_log = parse_boolean(value, "spectrum_sort_log");
  }
  for (const auto [name, target] : {
           std::pair<std::string_view, std::string*>{"spectrum_activity_key",
                                                     &params.spectrum.activity_attribute},
           std::pair<std::string_view, std::string*>{"spectrum_timestamp_key",
                                                     &params.spectrum.timestamp_attribute},
           std::pair<std::string_view, std::string*>{"spectrum_case_id_key",
                                                     &params.spectrum.case_id_attribute}}) {
    if (spectrum_option_supplied(name)) {
      const auto value = field(name);
      if (value.empty())
        throw std::invalid_argument(std::string(name) + ": expected a value");
      *target = value;
      if (target == &params.spectrum.activity_attribute) params.spectrum.activity_attribute_supplied = true;
    }
  }
  if (const auto value = field("batches");
      present ? present("batches") : !value.empty()) {
    params.batches = parse_boolean(value, "batches");
  }
  if (const auto value = field("batch_variant");
      present ? present("batch_variant") : !value.empty()) {
    if (value == "log" || value == "LOG") {
      params.batch_options.variant = BatchDiscoveryVariant::kLog;
    } else if (value == "pandas" || value == "PANDAS") {
      params.batch_options.variant = BatchDiscoveryVariant::kPandas;
    } else if (value == "polars" || value == "POLARS") {
      params.batch_options.variant = BatchDiscoveryVariant::kPolars;
    } else {
      throw std::invalid_argument(
          "batch_variant: expected log, pandas, or polars, got '" + value + "'");
    }
  }
  if (const auto value = field("batch_merge_distance_seconds");
      present ? present("batch_merge_distance_seconds") : !value.empty()) {
    params.batch_options.merge_distance_seconds =
        parse_finite_double(value, "batch_merge_distance_seconds");
  }
  if (const auto value = field("batch_min_size");
      present ? present("batch_min_size") : !value.empty()) {
    params.batch_options.min_batch_size =
        parse_nonnegative_size(value, "batch_min_size");
  }
  if (const auto value = field("batch_time_order");
      present ? present("batch_time_order") : !value.empty()) {
    params.batch_options.time_ordered = parse_boolean(value, "batch_time_order");
  }
  if (const auto value = field("batch_start_timestamp_attribute");
      present ? present("batch_start_timestamp_attribute") : !value.empty()) {
    // An explicit empty value intentionally selects the completion-time
    // fallback in the batch miner.
    params.batch_options.start_timestamp_attribute = value;
  }
  for (const auto [name, target] : {
           std::pair<std::string_view, std::string*>{
               "batch_activity_attribute", &params.batch_options.activity_attribute},
           std::pair<std::string_view, std::string*>{
               "batch_resource_attribute", &params.batch_options.resource_attribute},
           std::pair<std::string_view, std::string*>{
               "batch_timestamp_attribute", &params.batch_options.timestamp_attribute},
           std::pair<std::string_view, std::string*>{
               "batch_case_id_attribute", &params.batch_options.case_id_attribute},
           std::pair<std::string_view, std::string*>{
               "batch_event_id_attribute", &params.batch_options.event_id_attribute}}) {
    if (present ? present(name) : !field(name).empty()) {
      const auto value = field(name);
      if (value.empty()) {
        throw std::invalid_argument(std::string(name) +
                                    ": expected a non-empty attribute name");
      }
      *target = value;
    }
  }
  if (const auto value = field("minimum_self_distance_variant");
      present ? present("minimum_self_distance_variant") : !value.empty()) {
    if (value == "log" || value == "LOG") {
      params.minimum_self_distance.variant =
          MinimumSelfDistanceVariant::kLog;
    } else if (value == "pandas" || value == "PANDAS") {
      params.minimum_self_distance.variant =
          MinimumSelfDistanceVariant::kPandas;
    } else if (value == "polars" || value == "POLARS") {
      params.minimum_self_distance.variant =
          MinimumSelfDistanceVariant::kPolars;
    } else {
      throw std::invalid_argument(
          "minimum_self_distance_variant: expected log, pandas, or polars");
    }
  }
  if (const auto value = field("minimum_self_distance_activity_key");
      present ? present("minimum_self_distance_activity_key") : !value.empty()) {
    if (value.empty())
      throw std::invalid_argument(
          "minimum_self_distance_activity_key: expected a value");
    params.minimum_self_distance.activity_key = value;
  }
  if (const auto value = field("minimum_self_distance_case_id_key");
      present ? present("minimum_self_distance_case_id_key") : !value.empty()) {
    if (value.empty())
      throw std::invalid_argument(
          "minimum_self_distance_case_id_key: expected a value");
    params.minimum_self_distance.case_id_key = value;
  }
  const auto batches_supplied = present ? present("batches") : !field("batches").empty();
  for (const auto name : {std::string_view{"batch_variant"},
                          std::string_view{"batch_merge_distance_seconds"},
                          std::string_view{"batch_min_size"},
                          std::string_view{"batch_time_order"},
                          std::string_view{"batch_start_timestamp_attribute"},
                          std::string_view{"batch_activity_attribute"},
                          std::string_view{"batch_resource_attribute"},
                          std::string_view{"batch_timestamp_attribute"},
                          std::string_view{"batch_case_id_attribute"},
                          std::string_view{"batch_event_id_attribute"}}) {
    const bool option_supplied = present ? present(name) : !field(name).empty();
    if (option_supplied && (!batches_supplied || !params.batches)) {
      throw std::invalid_argument(std::string(name) + ": requires batches=true");
    }
  }
  if (!params.batch_options.event_id_attribute.empty() &&
      params.batch_options.variant == BatchDiscoveryVariant::kLog) {
    throw std::invalid_argument(
        "batch_event_id_attribute: requires batch_variant=pandas or polars");
  }

  if(exact_heuristic_pairs_requested(supplied)) {
    if(supplied("heuristic_most_common_paths"))throw std::invalid_argument("heuristic_most_common_paths_json: conflicts by presence with heuristic_most_common_paths");
    params.heuristic.most_common_paths=parse_exact_heuristic_pairs_json(exact_carrier("heuristic_most_common_paths_json","heuristic_most_common_paths_file"));
  }
  if(full_heuristic)params.heuristic=parse_exact_heuristic_options_json(exact_carrier("heuristic_options_json","heuristic_options_file"));
  record_exact_parsed_options(params);
  return params;
}

PetriAnalysisParams parse_petri_analysis_params(const FieldLookup& field) {
  return parse_petri_analysis_params(field, {});
}

PetriAnalysisParams parse_petri_analysis_params(const FieldLookup& field,
                                                const FieldPresence& present) {
  PetriAnalysisParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("petri_analysis_family")) {
    const auto value = require("petri_analysis_family");
    if (value == "marking_equation")
      params.family = PetriAnalysisFamily::kMarkingEquation;
    else if (value == "extended_marking_equation")
      params.family = PetriAnalysisFamily::kExtendedMarkingEquation;
    else if (value == "workflow_net")
      params.family = PetriAnalysisFamily::kWorkflowNet;
    else if (value == "soundness")
      params.family = PetriAnalysisFamily::kSoundness;
    else if (value == "woflan")
      params.family = PetriAnalysisFamily::kWoflan;
    else
      throw std::invalid_argument(
          "petri_analysis_family: expected marking_equation, "
          "extended_marking_equation, workflow_net, soundness, or woflan");
  }
  if (supplied("petri_analysis_miner"))
    params.miner = require("petri_analysis_miner");
  if (supplied("petri_analysis_trace_index"))
    params.trace_index = parse_nonnegative_size(
        require("petri_analysis_trace_index"), "petri_analysis_trace_index");
  const auto parse_marking_field = [&](std::string_view name, Marking& target) {
    if (!supplied(name)) return;
    const auto parsed = parse_marking(require(name), name);
    target.clear();
    target.reserve(parsed.size());
    for (const auto value : parsed) {
      if (value > static_cast<std::size_t>(
                      std::numeric_limits<std::int64_t>::max()))
        throw std::invalid_argument(std::string(name) +
                                    ": token count is too large");
      target.push_back(static_cast<std::int64_t>(value));
    }
  };
  parse_marking_field("petri_analysis_initial_marking", params.initial_marking);
  parse_marking_field("petri_analysis_final_marking", params.final_marking);
  const auto parse_doubles = [&](std::string_view name,
                                 std::vector<double>& target) {
    if (!supplied(name)) return;
    const auto value = require(name);
    target.clear();
    const auto parts = split_csv(value);
    if (parts.empty())
      throw std::invalid_argument(std::string(name) + ": expected a non-empty list");
    target.reserve(parts.size());
    for (const auto& part : parts) {
      const auto cost = parse_finite_double(part, name);
      if (cost < 0.0)
        throw std::invalid_argument(std::string(name) +
                                    ": costs must be non-negative");
      target.push_back(cost);
    }
  };
  parse_doubles("petri_analysis_transition_costs", params.transition_costs);
  parse_doubles("petri_analysis_model_costs", params.model_transition_costs);
  parse_doubles("petri_analysis_sync_costs",
                params.synchronous_transition_costs);
  parse_doubles("petri_analysis_log_costs", params.log_move_costs);
  if (supplied("petri_analysis_split_indices")) {
    const auto value = require("petri_analysis_split_indices");
    const auto parts = split_csv(value);
    if (parts.empty())
      throw std::invalid_argument(
          "petri_analysis_split_indices: expected a non-empty list");
    for (const auto& part : parts)
      params.split_indices.push_back(parse_nonnegative_size(
          part, "petri_analysis_split_indices"));
  }
  if (supplied("petri_analysis_max_k"))
    params.max_k_value = parse_nonnegative_size(
        require("petri_analysis_max_k"), "petri_analysis_max_k");
  if (supplied("petri_analysis_max_states"))
    params.max_states = parse_positive_size(
        require("petri_analysis_max_states"), "petri_analysis_max_states");
  if (supplied("petri_analysis_invariant_search_limit"))
    params.invariant_search_limit = parse_positive_size(
        require("petri_analysis_invariant_search_limit"),
        "petri_analysis_invariant_search_limit");
  if (supplied("petri_analysis_full_bootstrap"))
    params.full_bootstrap_required = parse_boolean(
        require("petri_analysis_full_bootstrap"),
        "petri_analysis_full_bootstrap");
  if (supplied("petri_analysis_diagnostics"))
    params.diagnostics = parse_boolean(require("petri_analysis_diagnostics"),
                                       "petri_analysis_diagnostics");
  if (supplied("petri_analysis_return_asap_when_unsound"))
    params.return_asap_when_unsound = parse_boolean(
        require("petri_analysis_return_asap_when_unsound"),
        "petri_analysis_return_asap_when_unsound");
  return params;
}

ProcessTreePlayoutParams parse_process_tree_playout_params(
    const FieldLookup& field) {
  return parse_process_tree_playout_params(field, {});
}

DeclarePlayoutParams parse_declare_playout_params(const FieldLookup& field) {
  return parse_declare_playout_params(field, {});
}

DeclarePlayoutParams parse_declare_playout_params(
    const FieldLookup& field, const FieldPresence& present) {
  DeclarePlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("traces"))
    params.n_traces = parse_nonnegative_size(require("traces"), "traces");
  if (supplied("min_length"))
    params.min_length = parse_nonnegative_size(require("min_length"), "min_length");
  if (supplied("max_length"))
    params.max_length = parse_nonnegative_size(require("max_length"), "max_length");
  if (supplied("seed"))
    params.seed = static_cast<std::uint64_t>(
        parse_nonnegative_size(require("seed"), "seed"));
  if (params.n_traces > 100000)
    throw std::invalid_argument("traces must not exceed 100000");
  if (params.max_length > 10000)
    throw std::invalid_argument("max_length must not exceed 10000");
  if (params.min_length > params.max_length)
    throw std::invalid_argument("min_length must not exceed max_length");
  return params;
}

ProcessTreePlayoutParams parse_process_tree_playout_params(
    const FieldLookup& field, const FieldPresence& present) {
  ProcessTreePlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("playout_variant")) {
    const auto value = require("playout_variant");
    if (value == "BASIC_PLAYOUT" || value == "basic" || value == "basic_playout")
      params.variant = ProcessTreePlayoutVariant::kBasicPlayout;
    else if (value == "EXTENSIVE" || value == "extensive")
      params.variant = ProcessTreePlayoutVariant::kExtensive;
    else if (value == "TOPBOTTOM" || value == "TOP_BOTTOM" || value == "topbottom" || value == "top_bottom")
      params.variant = ProcessTreePlayoutVariant::kTopBottom;
    else
      throw std::invalid_argument(
          "playout_variant: expected BASIC_PLAYOUT, EXTENSIVE, or TOPBOTTOM");
  }
  if (supplied("playout_traces"))
    params.traces = parse_positive_size(require("playout_traces"), "playout_traces");
  if (supplied("playout_max_steps"))
    params.max_steps = parse_nonnegative_size(require("playout_max_steps"), "playout_max_steps");
  if (supplied("playout_seed"))
    params.seed = parse_nonnegative_u64(require("playout_seed"), "playout_seed");
  if (supplied("playout_min_length"))
    params.min_length = parse_nonnegative_size(require("playout_min_length"), "playout_min_length");
  if (supplied("playout_max_length"))
    params.max_length = parse_nonnegative_size(require("playout_max_length"), "playout_max_length");
  if (supplied("playout_max_loop_occurrences"))
    params.max_loop_occurrences = parse_nonnegative_size(require("playout_max_loop_occurrences"), "playout_max_loop_occurrences");
  if (supplied("playout_max_traces"))
    params.max_traces = parse_positive_size(require("playout_max_traces"), "playout_max_traces");
  if (supplied("playout_max_trace_cap"))
    params.max_traces = parse_positive_size(require("playout_max_trace_cap"), "playout_max_trace_cap");
  if (supplied("playout_return_set_strings"))
    params.return_set_strings = parse_boolean(
        require("playout_return_set_strings"),
        "playout_return_set_strings");
  // The sampled variants repeat loops without a bound, as the reference
  // does; this opts in to max_loop_occurrences for them as well.
  if (supplied("playout_cap_sampled_loops"))
    params.cap_sampled_loops = parse_boolean(
        require("playout_cap_sampled_loops"), "playout_cap_sampled_loops");
  // A min_length above max_length is accepted, as by the reference (whose
  // choices and silent steps keep words outside the bounds).
  if (params.return_set_strings &&
      params.variant != ProcessTreePlayoutVariant::kExtensive)
    throw std::invalid_argument(
        "playout_return_set_strings requires EXTENSIVE variant");
  return params;
}

ExtensivePlayoutParams parse_extensive_playout_params(
    const FieldLookup& field) {
  return parse_extensive_playout_params(field, {});
}

ExtensivePlayoutParams parse_extensive_playout_params(
    const FieldLookup& field, const FieldPresence& present) {
  ExtensivePlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("extensive_return_elements")) {
    params.return_elements = parse_boolean(
        require("extensive_return_elements"), "extensive_return_elements");
  }
  if (supplied("extensive_max_length"))
    params.max_length = parse_nonnegative_size(
        require("extensive_max_length"), "extensive_max_length");
  if (supplied("extensive_max_marking_occ")) {
    const auto value = parse_nonnegative_size(
        require("extensive_max_marking_occ"), "extensive_max_marking_occ");
    if (value == 0)
      throw std::invalid_argument(
          "extensive_max_marking_occ must be positive when supplied");
    params.max_marking_occ = value;
  }
  return params;
}

OcpnPlayoutParams parse_ocpn_playout_params(const FieldLookup& field) {
  return parse_ocpn_playout_params(field, {});
}

OcpnPlayoutParams parse_ocpn_playout_params(
    const FieldLookup& field, const FieldPresence& present) {
  OcpnPlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  const auto name = supplied("ocpn_return_traces")
                        ? std::string_view("ocpn_return_traces")
                        : std::string_view("return_traces");
  if (supplied(name))
    params.return_traces = parse_boolean(require(name), name);
  return params;
}

DfgPlayoutParams parse_dfg_playout_params(const FieldLookup& field) {
  return parse_dfg_playout_params(field, {});
}

DfgPlayoutParams parse_dfg_playout_params(const FieldLookup& field,
                                           const FieldPresence& present) {
  DfgPlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty()) {
      throw std::invalid_argument(std::string(name) + ": expected a value");
    }
    return value;
  };
  const auto nonnegative = [&](std::string_view name) {
    return parse_nonnegative_size(require(name), name);
  };
  const auto positive = [&](std::string_view name) {
    return parse_positive_size(require(name), name);
  };
  const auto number = [&](std::string_view name) {
    return parse_finite_double(require(name), name);
  };

  if (supplied("dfg_playout_variant")) {
    const auto value = require("dfg_playout_variant");
    if (value == "classic" || value == "CLASSIC") {
      params.variant = DfgPlayoutVariant::kClassic;
    } else if (value == "performance" || value == "PERFORMANCE") {
      params.variant = DfgPlayoutVariant::kPerformance;
    } else {
      throw std::invalid_argument(
          "dfg_playout_variant: expected classic or performance");
    }
  }
  if (supplied("dfg_playout_max_variants"))
    params.max_variants = positive("dfg_playout_max_variants");
  if (supplied("dfg_playout_min_weighted_probability")) {
    params.min_weighted_probability =
        number("dfg_playout_min_weighted_probability");
    if (params.min_weighted_probability < 0.0 ||
        params.min_weighted_probability > 1.0)
      throw std::invalid_argument(
          "dfg_playout_min_weighted_probability must be between 0 and 1");
  }
  if (supplied("dfg_playout_max_occurrences_per_activity"))
    params.max_occurrences_per_activity =
        positive("dfg_playout_max_occurrences_per_activity");
  if (supplied("dfg_playout_interrupt_when_dfg_complete"))
    params.interrupt_when_dfg_complete = parse_boolean(
        require("dfg_playout_interrupt_when_dfg_complete"),
        "dfg_playout_interrupt_when_dfg_complete");
  if (supplied("dfg_playout_add_trace_if_takes_new_edges"))
    params.add_trace_if_takes_new_edges = parse_boolean(
        require("dfg_playout_add_trace_if_takes_new_edges"),
        "dfg_playout_add_trace_if_takes_new_edges");
  if (supplied("dfg_playout_max_execution_time_ms"))
    params.max_execution_time_ms =
        nonnegative("dfg_playout_max_execution_time_ms");
  if (supplied("dfg_playout_return_variants"))
    params.return_variants = parse_boolean(require("dfg_playout_return_variants"),
                                           "dfg_playout_return_variants");
  if (supplied("dfg_playout_return_only_if_complete"))
    params.return_only_if_complete = parse_boolean(
        require("dfg_playout_return_only_if_complete"),
        "dfg_playout_return_only_if_complete");
  if (supplied("dfg_playout_min_variant_occurrences"))
    params.min_variant_occurrences =
        positive("dfg_playout_min_variant_occurrences");
  if (supplied("dfg_playout_traces"))
    params.traces = positive("dfg_playout_traces");
  if (supplied("dfg_playout_case_arrival_rate")) {
    params.case_arrival_rate = number("dfg_playout_case_arrival_rate");
    if (params.case_arrival_rate < 0.0)
      throw std::invalid_argument(
          "dfg_playout_case_arrival_rate must be non-negative");
  }
  if (supplied("dfg_playout_seed"))
    params.seed = parse_nonnegative_u64(require("dfg_playout_seed"),
                                        "dfg_playout_seed");
  if (supplied("dfg_playout_max_events_per_trace"))
    params.max_events_per_trace =
        positive("dfg_playout_max_events_per_trace");
  if (supplied("dfg_playout_max_steps"))
    params.max_events_per_trace = positive("dfg_playout_max_steps");
  if (supplied("dfg_playout_start_time"))
    params.start_time = require("dfg_playout_start_time");
  if (supplied("dfg_playout_activity_key"))
    params.activity_key = require("dfg_playout_activity_key");
  if (supplied("dfg_playout_timestamp_key"))
    params.timestamp_key = require("dfg_playout_timestamp_key");
  if (supplied("dfg_playout_case_id_key"))
    params.case_id_key = require("dfg_playout_case_id_key");
  if (supplied("dfg_playout_artificial_start_activity"))
    params.artificial_start_activity =
        require("dfg_playout_artificial_start_activity");
  if (supplied("dfg_playout_artificial_end_activity"))
    params.artificial_end_activity =
        require("dfg_playout_artificial_end_activity");
  return params;
}

StochasticPlayoutParams parse_stochastic_playout_params(
    const FieldLookup& field) {
  return parse_stochastic_playout_params(field, {});
}

StochasticPlayoutParams parse_stochastic_playout_params(
    const FieldLookup& field, const FieldPresence& present) {
  StochasticPlayoutParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("stochastic_traces"))
    params.traces = parse_positive_size(require("stochastic_traces"),
                                        "stochastic_traces");
  if (supplied("stochastic_max_steps"))
    params.max_steps = parse_nonnegative_size(require("stochastic_max_steps"),
                                              "stochastic_max_steps");
  if (supplied("stochastic_seed"))
    params.seed = parse_nonnegative_u64(require("stochastic_seed"),
                                        "stochastic_seed");
  if (supplied("stochastic_transition_weights")) {
    const auto value = require("stochastic_transition_weights");
    std::size_t begin = 0;
    for (std::size_t i = 0; i <= value.size(); ++i) {
      if (i < value.size() && value[i] != ',') continue;
      const auto token = value.substr(begin, i - begin);
      const auto first = token.find_first_not_of(" \t\r\n");
      if (first == std::string_view::npos)
        throw std::invalid_argument(
            "stochastic_transition_weights: expected non-negative values");
      const auto last = token.find_last_not_of(" \t\r\n");
      const double weight = parse_finite_double(
          token.substr(first, last - first + 1),
          "stochastic_transition_weights");
      if (weight < 0.0)
        throw std::invalid_argument(
            "stochastic_transition_weights must be non-negative");
      params.transition_weights.push_back(weight);
      begin = i + 1;
    }
    if (params.transition_weights.empty())
      throw std::invalid_argument(
          "stochastic_transition_weights: expected a non-empty list");
  }
  if (supplied("stochastic_fit_from_log"))
    params.fit_from_log = parse_boolean(require("stochastic_fit_from_log"),
                                        "stochastic_fit_from_log");
  if (supplied("stochastic_stop_at_final"))
    params.stop_at_final = parse_boolean(require("stochastic_stop_at_final"),
                                         "stochastic_stop_at_final");
  if (supplied("stochastic_return_visited_elements"))
    params.return_visited_elements = parse_boolean(
        require("stochastic_return_visited_elements"),
        "stochastic_return_visited_elements");
  if (supplied("stochastic_start"))
    params.start = parse_finite_double(require("stochastic_start"),
                                       "stochastic_start");
  if (supplied("stochastic_case_interval")) {
    params.case_interval = parse_finite_double(
        require("stochastic_case_interval"), "stochastic_case_interval");
    if (params.case_interval < 0.0)
      throw std::invalid_argument(
          "stochastic_case_interval must be non-negative");
  }
  if (supplied("stochastic_event_interval")) {
    params.event_interval = parse_finite_double(
        require("stochastic_event_interval"), "stochastic_event_interval");
    if (params.event_interval < 0.0)
      throw std::invalid_argument(
          "stochastic_event_interval must be non-negative");
  }
  if (supplied("stochastic_initial_marking"))
    params.initial_marking = parse_uint32_marking(
        require("stochastic_initial_marking"), "stochastic_initial_marking");
  if (supplied("stochastic_final_marking"))
    params.final_marking = parse_uint32_marking(
        require("stochastic_final_marking"), "stochastic_final_marking");
  return params;
}

StochasticPetriParams parse_stochastic_petri_params(
    const FieldLookup& field) {
  return parse_stochastic_petri_params(field, {});
}

StochasticPetriParams parse_stochastic_petri_params(
    const FieldLookup& field, const FieldPresence& present) {
  StochasticPetriParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("stochastic_petri_rates")) {
    for (const auto& token : split_csv(require("stochastic_petri_rates"))) {
      const auto rate = parse_finite_double(token, "stochastic_petri_rates");
      if (rate < 0.0)
        throw std::invalid_argument(
            "stochastic_petri_rates must be non-negative");
      params.transition_rates.push_back(rate);
    }
    if (params.transition_rates.empty())
      throw std::invalid_argument("stochastic_petri_rates: expected values");
  }
  if (supplied("stochastic_petri_initial_marking"))
    params.initial_marking = parse_uint32_marking(
        require("stochastic_petri_initial_marking"),
        "stochastic_petri_initial_marking");
  if (supplied("stochastic_petri_immediate_transitions")) {
    for (const auto& token :
         split_csv(require("stochastic_petri_immediate_transitions")))
      params.immediate_transitions.push_back(parse_nonnegative_size(
          token, "stochastic_petri_immediate_transitions"));
  }
  if (supplied("stochastic_petri_max_states"))
    params.max_states = parse_positive_size(
        require("stochastic_petri_max_states"),
        "stochastic_petri_max_states");
  if (supplied("stochastic_petri_analysis")) {
    const auto value = require("stochastic_petri_analysis");
    if (value == "reachability")
      params.analysis = StochasticPetriAnalysisVariant::kReachability;
    else if (value == "transient")
      params.analysis = StochasticPetriAnalysisVariant::kTransient;
    else if (value == "steady_state")
      params.analysis = StochasticPetriAnalysisVariant::kSteadyState;
    else
      throw std::invalid_argument(
          "stochastic_petri_analysis must be reachability, transient, or steady_state");
  }
  if (supplied("stochastic_petri_time")) {
    params.analysis_time_seconds =
        parse_finite_double(require("stochastic_petri_time"),
                            "stochastic_petri_time");
    if (params.analysis_time_seconds < 0.0)
      throw std::invalid_argument(
          "stochastic_petri_time must be non-negative");
    if (params.analysis_time_seconds > kStochasticPetriMaxTransientTimeSeconds)
      throw std::invalid_argument(
          "stochastic_petri_time exceeds the transient safety limit");
  }
  if (supplied("stochastic_petri_initial_state"))
    params.analysis_initial_state = parse_nonnegative_size(
        require("stochastic_petri_initial_state"),
        "stochastic_petri_initial_state");
  if (supplied("stochastic_petri_initial_probabilities")) {
    for (const auto& token : split_csv(
             require("stochastic_petri_initial_probabilities"))) {
      const auto probability = parse_finite_double(
          token, "stochastic_petri_initial_probabilities");
      if (probability < 0.0)
        throw std::invalid_argument(
            "stochastic_petri_initial_probabilities must be non-negative");
      params.analysis_initial_probabilities.push_back(probability);
    }
    if (params.analysis_initial_probabilities.empty())
      throw std::invalid_argument(
          "stochastic_petri_initial_probabilities: expected values");
    double mass = 0.0;
    for (const auto probability : params.analysis_initial_probabilities)
      mass += probability;
    if (!std::isfinite(mass) || std::abs(mass - 1.0) > 1e-10)
      throw std::invalid_argument(
          "stochastic_petri_initial_probabilities must have unit mass");
  }
  if (params.analysis_initial_state &&
      !params.analysis_initial_probabilities.empty())
    throw std::invalid_argument(
        "stochastic Petri analysis accepts an initial state or probability vector, not both");
  const bool transient_controls = supplied("stochastic_petri_time") ||
                                  params.analysis_initial_state.has_value() ||
                                  !params.analysis_initial_probabilities.empty();
  if (params.analysis == StochasticPetriAnalysisVariant::kReachability &&
      transient_controls)
    throw std::invalid_argument(
        "stochastic Petri transient controls require analysis=transient");
  if (params.analysis == StochasticPetriAnalysisVariant::kSteadyState &&
      transient_controls)
    throw std::invalid_argument(
        "stochastic Petri steady_state does not accept transient controls");
  return params;
}

StochasticMapParams parse_stochastic_map_params(const FieldLookup& field) {
  return parse_stochastic_map_params(field, {});
}

StochasticMapParams parse_stochastic_map_params(
    const FieldLookup& field, const FieldPresence& present) {
  StochasticMapParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  const auto parse_distribution = [](std::string_view value) {
    if (value == "deterministic") return StochasticMapDistribution::kDeterministic;
    if (value == "exponential") return StochasticMapDistribution::kExponential;
    if (value == "constant0" || value == "constant_zero")
      return StochasticMapDistribution::kConstant0;
    if (value == "immediate") return StochasticMapDistribution::kImmediate;
    if (value == "normal") return StochasticMapDistribution::kNormal;
    if (value == "uniform") return StochasticMapDistribution::kUniform;
    if (value == "lognormal" || value == "log_normal")
      return StochasticMapDistribution::kLogNormal;
    if (value == "gamma") return StochasticMapDistribution::kGamma;
    throw std::invalid_argument(
        "stochastic_map_distribution: expected deterministic, exponential, "
        "constant0, immediate, normal, uniform, lognormal, or gamma");
  };
  if (supplied("stochastic_map_source")) {
    const auto value = require("stochastic_map_source");
    if (value == "log" || value == "fit")
      params.source = StochasticMapSource::kLog;
    else if (value == "performance_dfg" || value == "dfg")
      params.source = StochasticMapSource::kPerformanceDfg;
    else
      throw std::invalid_argument(
          "stochastic_map_source: expected log or performance_dfg");
  }
  if (supplied("stochastic_map_distribution")) {
    const auto value = require("stochastic_map_distribution");
    if (value == "automatic" || value == "auto") {
      if (params.source != StochasticMapSource::kLog)
        throw std::invalid_argument("automatic stochastic-map fitting requires source log");
      params.fit.distribution.reset();
    } else {
      const auto distribution = parse_distribution(value);
      params.fit.distribution = distribution;
      params.performance.distribution = distribution;
    }
  }
  if (supplied("stochastic_map_default_parameter")) {
    const auto value = parse_finite_double(
        require("stochastic_map_default_parameter"),
        "stochastic_map_default_parameter");
    if (value < 0.0)
      throw std::invalid_argument(
          "stochastic_map_default_parameter must be non-negative");
    params.fit.default_parameter = value;
    params.performance.default_parameter = value;
  }
  if ((params.fit.distribution == StochasticMapDistribution::kExponential) &&
      params.fit.default_parameter <= 0.0)
    throw std::invalid_argument(
        "stochastic_map_default_parameter must be positive for exponential maps");
  if ((params.fit.distribution == StochasticMapDistribution::kGamma) &&
      params.fit.default_parameter <= 0.0)
    throw std::invalid_argument(
        "stochastic_map_default_parameter must be positive for gamma maps");
  if (supplied("stochastic_map_silent_transitions_immediate"))
    params.fit.silent_transitions_immediate = parse_boolean(
        require("stochastic_map_silent_transitions_immediate"),
        "stochastic_map_silent_transitions_immediate");
  if (supplied("stochastic_map_zero_duration_immediate")) {
    const auto value = parse_boolean(
        require("stochastic_map_zero_duration_immediate"),
        "stochastic_map_zero_duration_immediate");
    params.fit.zero_duration_immediate = value;
    params.performance.zero_duration_immediate = value;
  }
  if (supplied("stochastic_map_fit_activation_weights"))
    params.fit.fit_activation_weights = parse_boolean(
        require("stochastic_map_fit_activation_weights"),
        "stochastic_map_fit_activation_weights");
  if (supplied("stochastic_map_fit_timing"))
    params.fit.fit_timing = parse_boolean(
        require("stochastic_map_fit_timing"), "stochastic_map_fit_timing");
  if (supplied("stochastic_map_default_activation_weight")) {
    const auto value = parse_finite_double(
        require("stochastic_map_default_activation_weight"),
        "stochastic_map_default_activation_weight");
    if (value < 0.0)
      throw std::invalid_argument(
          "stochastic_map_default_activation_weight must be non-negative");
    params.performance.default_activation_weight = value;
  }
  if (supplied("stochastic_map_frequency_activation_weights"))
    params.performance.frequency_activation_weights = parse_boolean(
        require("stochastic_map_frequency_activation_weights"),
        "stochastic_map_frequency_activation_weights");
  if (supplied("stochastic_map_conversion_variant")) {
    const auto value = require("stochastic_map_conversion_variant");
    if (value == "activity_defines_place" || value == "activity")
      params.performance.conversion.variant =
          DfgPetriConversionVariant::kActivityDefinesPlace;
    else if (value == "invisibles_no_duplicates" || value == "invisibles")
      params.performance.conversion.variant =
          DfgPetriConversionVariant::kInvisiblesNoDuplicates;
    else
      throw std::invalid_argument(
          "stochastic_map_conversion_variant: expected activity_defines_place or "
          "invisibles_no_duplicates");
  }
  if (supplied("stochastic_map_max_states")) {
    params.max_states = parse_positive_size(
        require("stochastic_map_max_states"), "stochastic_map_max_states");
    if (params.max_states > kStochasticPetriMaxGeneratorStates)
      throw std::invalid_argument(
          "stochastic_map_max_states exceeds the dense generator safety limit");
  }
  if (supplied("stochastic_map_initial_marking"))
    params.initial_marking = parse_uint32_marking(
        require("stochastic_map_initial_marking"),
        "stochastic_map_initial_marking");
  return params;
}

MonteCarloParams parse_monte_carlo_params(const FieldLookup& field) {
  return parse_monte_carlo_params(field, {});
}

MonteCarloParams parse_monte_carlo_params(const FieldLookup& field,
                                          const FieldPresence& present) {
  return parse_monte_carlo_params(field, present,
                                  kMonteCarloRequestMapMaxRecords);
}

MonteCarloParams parse_monte_carlo_params(
    const FieldLookup& field, const FieldPresence& present,
    std::size_t max_stochastic_map_records) {
  MonteCarloParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  const auto trim = [](std::string_view value) {
    const auto first = value.find_first_not_of(" \t\r\n");
    if (first == std::string_view::npos) return std::string_view{};
    const auto last = value.find_last_not_of(" \t\r\n");
    return value.substr(first, last - first + 1);
  };
  const auto nonnegative = [&](std::string_view name) {
    const double value = parse_finite_double(require(name), name);
    if (value < 0.0)
      throw std::invalid_argument(std::string(name) +
                                  " must be non-negative");
    return value;
  };

  const auto nonempty_trimmed = [&](std::string_view name) {
    const auto value = std::string(trim(require(name)));
    if (value.empty())
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty value");
    return value;
  };

  const bool arrival_ratio_supplied =
      supplied("monte_carlo_case_arrival_ratio");
  const bool arrival_seconds_supplied =
      supplied("monte_carlo_case_arrival_seconds");
  if (arrival_ratio_supplied && arrival_seconds_supplied)
    throw std::invalid_argument(
        "monte_carlo_case_arrival_ratio and "
        "monte_carlo_case_arrival_seconds cannot both be supplied");

  if (supplied("monte_carlo_simulations"))
    params.simulations = parse_positive_size(require("monte_carlo_simulations"),
                                             "monte_carlo_simulations");
  if (arrival_ratio_supplied) {
    params.case_arrival_ratio =
        nonnegative("monte_carlo_case_arrival_ratio");
  } else if (arrival_seconds_supplied) {
    params.case_arrival_seconds =
        nonnegative("monte_carlo_case_arrival_seconds");
  }
  if (supplied("monte_carlo_max_steps"))
    params.max_steps =
        parse_nonnegative_size(require("monte_carlo_max_steps"),
                               "monte_carlo_max_steps");
  if (supplied("monte_carlo_seed"))
    params.seed = parse_nonnegative_u64(require("monte_carlo_seed"),
                                       "monte_carlo_seed");
  if (supplied("monte_carlo_numpy_legacy_seed")) {
    const auto seed = parse_nonnegative_u64(require("monte_carlo_numpy_legacy_seed"),
                                            "monte_carlo_numpy_legacy_seed");
    if (seed > std::numeric_limits<std::uint32_t>::max())
      throw std::invalid_argument("monte_carlo_numpy_legacy_seed must be below 2^32");
    params.numpy_legacy_seed = static_cast<std::uint32_t>(seed);
  }
  if (supplied("monte_carlo_numpy_choice_order")) {
    if (!supplied("monte_carlo_numpy_legacy_seed"))
      throw std::invalid_argument(
          "monte_carlo_numpy_choice_order requires monte_carlo_numpy_legacy_seed");
    const auto text = std::string(require("monte_carlo_numpy_choice_order"));
    std::size_t begin = 0;
    while (begin <= text.size()) {
      const auto end = text.find(',', begin);
      const auto item = trim(std::string_view(text).substr(
          begin, end == std::string::npos ? std::string::npos : end - begin));
      params.numpy_choice_order.push_back(
          parse_nonnegative_size(std::string(item), "monte_carlo_numpy_choice_order"));
      if (end == std::string::npos) break;
      begin = end + 1;
    }
  }
  if (supplied("monte_carlo_start"))
    params.start = parse_finite_double(require("monte_carlo_start"),
                                       "monte_carlo_start");
  if (supplied("monte_carlo_default_duration_seconds"))
    params.default_duration_seconds =
        nonnegative("monte_carlo_default_duration_seconds");
  if (supplied("monte_carlo_default_resources_per_place"))
    params.default_resources_per_place = parse_nonnegative_size(
        require("monte_carlo_default_resources_per_place"),
        "monte_carlo_default_resources_per_place");
  if (supplied("monte_carlo_enable_diagnostics"))
    params.enable_diagnostics = parse_boolean(
        require("monte_carlo_enable_diagnostics"),
        "monte_carlo_enable_diagnostics");
  if (supplied("monte_carlo_stop_at_final"))
    params.stop_at_final = parse_boolean(require("monte_carlo_stop_at_final"),
                                         "monte_carlo_stop_at_final");
  if (supplied("monte_carlo_activity_key"))
    params.activity_key = nonempty_trimmed("monte_carlo_activity_key");
  if (supplied("monte_carlo_timestamp_key"))
    params.timestamp_key = nonempty_trimmed("monte_carlo_timestamp_key");
  if (supplied("monte_carlo_initial_marking"))
    params.initial_marking = parse_uint32_marking(
        require("monte_carlo_initial_marking"),
        "monte_carlo_initial_marking");
  if (supplied("monte_carlo_final_marking"))
    params.final_marking = parse_uint32_marking(
        require("monte_carlo_final_marking"), "monte_carlo_final_marking");
  if (supplied("monte_carlo_diagnostic_interval"))
    params.diagnostic_interval = parse_positive_size(
        require("monte_carlo_diagnostic_interval"),
        "monte_carlo_diagnostic_interval");
  if (supplied("monte_carlo_small_scale_factor")) {
    params.small_scale_factor = parse_finite_double(
        require("monte_carlo_small_scale_factor"),
        "monte_carlo_small_scale_factor");
    if (params.small_scale_factor <= 0.0)
      throw std::invalid_argument(
          "monte_carlo_small_scale_factor must be positive");
  }
  if (supplied("monte_carlo_max_thread_execution_time")) {
    params.max_thread_execution_time = parse_finite_double(
        require("monte_carlo_max_thread_execution_time"),
        "monte_carlo_max_thread_execution_time");
    if (params.max_thread_execution_time <= 0.0)
      throw std::invalid_argument(
          "monte_carlo_max_thread_execution_time must be positive");
  }
  if (supplied("monte_carlo_token_replay_variant")) {
    std::string variant =
        std::string(trim(require("monte_carlo_token_replay_variant")));
    std::transform(variant.begin(), variant.end(), variant.begin(),
                   [](unsigned char c) {
                     return static_cast<char>(std::tolower(c));
                   });
    if (variant == "forward" || variant == "token_replay") {
      params.token_replay_variant = TokenReplayVariant::kForward;
    } else if (variant == "backwards") {
      params.token_replay_variant = TokenReplayVariant::kBackwards;
    } else {
      throw std::invalid_argument(
          "monte_carlo_token_replay_variant: expected forward, token_replay, or backwards");
    }
  }
  if (supplied("monte_carlo_force_distribution")) {
    std::string distribution =
        std::string(trim(require("monte_carlo_force_distribution")));
    std::transform(distribution.begin(), distribution.end(), distribution.begin(),
                   [](unsigned char c) {
                     return static_cast<char>(std::tolower(c));
                   });
    if (distribution == "normal") {
      params.force_distribution = MonteCarloDurationDistribution::kNormal;
    } else if (distribution == "uniform") {
      params.force_distribution = MonteCarloDurationDistribution::kUniform;
    } else if (distribution == "exponential") {
      params.force_distribution = MonteCarloDurationDistribution::kExponential;
    } else {
      throw std::invalid_argument(
          "monte_carlo_force_distribution must be normal, uniform, or exponential");
    }
  }

  if (supplied("monte_carlo_transition_weights")) {
    const auto value = require("monte_carlo_transition_weights");
    std::size_t begin = 0;
    for (std::size_t i = 0; i <= value.size(); ++i) {
      if (i < value.size() && value[i] != ',') continue;
      const auto token = value.substr(begin, i - begin);
      const auto first = token.find_first_not_of(" \t\r\n");
      if (first == std::string_view::npos)
        throw std::invalid_argument(
            "monte_carlo_transition_weights: expected finite values");
      const auto last = token.find_last_not_of(" \t\r\n");
      const double weight = parse_finite_double(
          token.substr(first, last - first + 1),
          "monte_carlo_transition_weights");
      params.transition_weights.push_back(weight);
      begin = i + 1;
    }
    if (params.transition_weights.empty())
      throw std::invalid_argument(
          "monte_carlo_transition_weights: expected a non-empty list");
  }

  if (supplied("monte_carlo_transition_durations")) {
    const auto value = require("monte_carlo_transition_durations");
    std::size_t begin = 0;
    for (std::size_t i = 0; i <= value.size(); ++i) {
      if (i < value.size() && value[i] != ',') continue;
      auto token = value.substr(begin, i - begin);
      const auto first = token.find_first_not_of(" \t\r\n");
      if (first == std::string_view::npos)
        throw std::invalid_argument(
            "monte_carlo_transition_durations: expected distribution:value entries");
      const auto last = token.find_last_not_of(" \t\r\n");
      token = token.substr(first, last - first + 1);
      std::size_t separator = token.find(':');
      if (separator == std::string_view::npos) separator = token.find('=');
      if (separator == std::string_view::npos || separator == 0 ||
          separator + 1 > token.size())
        throw std::invalid_argument(
            "monte_carlo_transition_durations: expected distribution:param entries");
      std::string distribution(trim(token.substr(0, separator)));
      std::transform(distribution.begin(), distribution.end(), distribution.begin(),
                     [](unsigned char c) {
                       return static_cast<char>(std::tolower(c));
                     });
      MonteCarloDurationDistribution kind;
      if (distribution == "deterministic") {
        kind = MonteCarloDurationDistribution::kDeterministic;
      } else if (distribution == "exponential") {
        kind = MonteCarloDurationDistribution::kExponential;
      } else if (distribution == "constant0") {
        kind = MonteCarloDurationDistribution::kConstant0;
      } else if (distribution == "immediate") {
        kind = MonteCarloDurationDistribution::kImmediate;
      } else if (distribution == "normal") {
        kind = MonteCarloDurationDistribution::kNormal;
      } else if (distribution == "uniform") {
        kind = MonteCarloDurationDistribution::kUniform;
      } else if (distribution == "lognormal") {
        kind = MonteCarloDurationDistribution::kLogNormal;
      } else if (distribution == "gamma") {
        kind = MonteCarloDurationDistribution::kGamma;
      } else {
        throw std::invalid_argument(
            "monte_carlo_transition_durations: unknown distribution '" +
            distribution + "'");
      }
      std::vector<double> values;
      const auto parameter_text = token.substr(separator + 1);
      if (!parameter_text.empty()) {
        std::size_t parameter_begin = 0;
        for (std::size_t parameter_index = 0;
             parameter_index <= parameter_text.size(); ++parameter_index) {
          if (parameter_index < parameter_text.size() &&
              parameter_text[parameter_index] != ';')
            continue;
          const auto parameter = std::string(trim(parameter_text.substr(
              parameter_begin, parameter_index - parameter_begin)));
          if (parameter.empty())
            throw std::invalid_argument(
                "monte_carlo_transition_durations: expected finite parameters");
          values.push_back(parse_finite_double(
              parameter, "monte_carlo_transition_durations"));
          parameter_begin = parameter_index + 1;
        }
      }
      const bool zero_arity =
          kind == MonteCarloDurationDistribution::kConstant0 ||
          kind == MonteCarloDurationDistribution::kImmediate;
      const std::size_t expected_arity =
          kind == MonteCarloDurationDistribution::kNormal ||
                  kind == MonteCarloDurationDistribution::kUniform
              ? 2
              : kind == MonteCarloDurationDistribution::kLogNormal ||
                        kind == MonteCarloDurationDistribution::kGamma
                    ? 3
                    : 1;
      const bool exponential = kind == MonteCarloDurationDistribution::kExponential;
      if ((!zero_arity && values.size() != expected_arity &&
           !(exponential && values.size() == 2)) ||
          (zero_arity && values.size() > 1))
        throw std::invalid_argument(
            "monte_carlo_transition_durations: wrong parameter count for '" +
            distribution + "'");
      MonteCarloDuration duration;
      duration.distribution = kind;
      if (!values.empty()) duration.value_seconds = values[0];
      if (values.size() > 1) duration.secondary_seconds = values[1];
      if (values.size() > 2) duration.tertiary_seconds = values[2];
      const bool signed_location = kind == MonteCarloDurationDistribution::kNormal ||
                                   kind == MonteCarloDurationDistribution::kUniform;
      const bool shape_family = kind == MonteCarloDurationDistribution::kLogNormal ||
                                kind == MonteCarloDurationDistribution::kGamma;
      if ((!signed_location && duration.value_seconds < 0.0) ||
          (!shape_family && !exponential && duration.secondary_seconds < 0.0) ||
          duration.tertiary_seconds < 0.0)
        throw std::invalid_argument(
            "monte_carlo_transition_durations: invalid negative parameter");
      if (kind == MonteCarloDurationDistribution::kNormal &&
          duration.value_seconds < 0.0 && duration.secondary_seconds == 0.0)
        throw std::invalid_argument(
            "monte_carlo_transition_durations: normal has no non-negative support");
      if (kind == MonteCarloDurationDistribution::kUniform &&
          (!std::isfinite(duration.value_seconds + duration.secondary_seconds) ||
           (duration.value_seconds < 0.0 &&
            duration.value_seconds + duration.secondary_seconds <= 0.0)))
        throw std::invalid_argument(
            "monte_carlo_transition_durations: uniform requires finite non-negative support");
      if (exponential && duration.value_seconds == 0.0 && duration.secondary_seconds < 0.0)
        throw std::invalid_argument(
            "monte_carlo_transition_durations: exponential has no non-negative support");
      if (shape_family &&
          (duration.value_seconds <= 0.0 ||
           (duration.tertiary_seconds == 0.0 && duration.secondary_seconds < 0.0)))
        throw std::invalid_argument(
            "monte_carlo_transition_durations lognormal/gamma require positive shape and nonnegative support");
      params.transition_durations.push_back(duration);
      begin = i + 1;
    }
    if (params.transition_durations.empty())
      throw std::invalid_argument(
          "monte_carlo_transition_durations: expected a non-empty list");
  }

  if (supplied("monte_carlo_resources_per_place")) {
    const auto value = require("monte_carlo_resources_per_place");
    std::size_t begin = 0;
    for (std::size_t i = 0; i <= value.size(); ++i) {
      if (i < value.size() && value[i] != ',') continue;
      auto token = value.substr(begin, i - begin);
      const auto first = token.find_first_not_of(" \t\r\n");
      if (first == std::string_view::npos)
        throw std::invalid_argument(
            "monte_carlo_resources_per_place: expected place=count entries");
      const auto last = token.find_last_not_of(" \t\r\n");
      token = token.substr(first, last - first + 1);
      const auto separator = token.find('=');
      if (separator == std::string_view::npos || separator == 0 ||
          separator + 1 >= token.size())
        throw std::invalid_argument(
            "monte_carlo_resources_per_place: expected place=count entries");
      const auto place = parse_nonnegative_size(
          trim(token.substr(0, separator)),
          "monte_carlo_resources_per_place");
      const auto capacity = parse_nonnegative_size(
          trim(token.substr(separator + 1)),
          "monte_carlo_resources_per_place");
      if (!params.resources_per_place.emplace(place, capacity).second)
        throw std::invalid_argument(
            "monte_carlo_resources_per_place: duplicate place");
      begin = i + 1;
    }
    if (params.resources_per_place.empty())
      throw std::invalid_argument(
          "monte_carlo_resources_per_place: expected a non-empty map");
  }

  if (supplied("monte_carlo_provided_stochastic_map")) {
    constexpr std::string_view map_name =
        "monte_carlo_provided_stochastic_map";
    const auto value = std::string(trim(require(map_name)));
    std::string lowered(value);
    std::transform(lowered.begin(), lowered.end(), lowered.begin(),
                   [](unsigned char c) {
                     return static_cast<char>(std::tolower(c));
                   });
    if (lowered == "empty") {
      params.stochastic_map = StochasticMap{};
    } else {
      StochasticMap map;
      std::set<std::size_t> indexes;
      std::size_t record_begin = 0;
      for (std::size_t i = 0; i <= value.size(); ++i) {
        if (i < value.size() && value[i] != ',') continue;
        auto record = value.substr(record_begin, i - record_begin);
        const auto record_first = record.find_first_not_of(" \t\r\n");
        if (record_first == std::string_view::npos)
          throw std::invalid_argument(std::string(map_name) +
                                      ": expected map records");
        const auto record_last = record.find_last_not_of(" \t\r\n");
        record = record.substr(record_first,
                               record_last - record_first + 1);

        if (map.transitions.size() >= max_stochastic_map_records) {
          throw std::invalid_argument(
              std::string(map_name) +
              ": supplied transition map exceeds the record limit");
        }

        std::vector<std::string> fields;
        std::size_t field_begin = 0;
        for (std::size_t j = 0; j <= record.size(); ++j) {
          if (j < record.size() && record[j] != ':') continue;
          if (fields.size() >= 8)
            throw std::invalid_argument(
                std::string(map_name) +
                ": expected index:timing:distribution:p1:p2:p3:weight:priority records");
          auto part = record.substr(field_begin, j - field_begin);
          const auto first = part.find_first_not_of(" \t\r\n");
          if (first == std::string_view::npos)
            throw std::invalid_argument(std::string(map_name) +
                                        ": map fields must not be empty");
          const auto last = part.find_last_not_of(" \t\r\n");
          fields.emplace_back(part.substr(first, last - first + 1));
          field_begin = j + 1;
        }
        if (fields.size() != 8)
          throw std::invalid_argument(
              std::string(map_name) +
              ": expected index:timing:distribution:p1:p2:p3:weight:priority records");

        const auto index = parse_nonnegative_size(fields[0], map_name);
        std::string timing(fields[1]);
        std::transform(timing.begin(), timing.end(), timing.begin(),
                       [](unsigned char c) {
                         return static_cast<char>(std::tolower(c));
                       });
        StochasticMapTiming timing_value;
        if (timing == "timed") {
          timing_value = StochasticMapTiming::kTimed;
        } else if (timing == "immediate") {
          timing_value = StochasticMapTiming::kImmediate;
        } else {
          throw std::invalid_argument(std::string(map_name) +
                                      ": timing must be timed or immediate");
        }

        std::string distribution(fields[2]);
        std::transform(distribution.begin(), distribution.end(),
                       distribution.begin(), [](unsigned char c) {
                         return static_cast<char>(std::tolower(c));
                       });
        StochasticMapDistribution distribution_value;
        if (distribution == "deterministic") {
          distribution_value = StochasticMapDistribution::kDeterministic;
        } else if (distribution == "exponential") {
          distribution_value = StochasticMapDistribution::kExponential;
        } else if (distribution == "constant0") {
          distribution_value = StochasticMapDistribution::kConstant0;
        } else if (distribution == "immediate") {
          distribution_value = StochasticMapDistribution::kImmediate;
        } else if (distribution == "normal") {
          distribution_value = StochasticMapDistribution::kNormal;
        } else if (distribution == "uniform") {
          distribution_value = StochasticMapDistribution::kUniform;
        } else if (distribution == "lognormal") {
          distribution_value = StochasticMapDistribution::kLogNormal;
        } else if (distribution == "gamma") {
          distribution_value = StochasticMapDistribution::kGamma;
        } else {
          throw std::invalid_argument(std::string(map_name) +
                                      ": unknown distribution '" +
                                      distribution + "'");
        }

        StochasticMapTransition transition;
        transition.transition = index;
        transition.timing = timing_value;
        transition.distribution = distribution_value;
        transition.parameter = parse_finite_double(fields[3], map_name);
        transition.secondary_parameter =
            parse_finite_double(fields[4], map_name);
        transition.tertiary_parameter =
            parse_finite_double(fields[5], map_name);
        transition.activation_weight =
            parse_finite_double(fields[6], map_name);
        transition.priority = parse_signed_int(fields[7], map_name);
        if (!indexes.insert(index).second)
          throw std::invalid_argument(std::string(map_name) +
                                      ": duplicate transition index");
        map.transitions.push_back(transition);
        record_begin = i + 1;
      }
      if (map.transitions.empty())
        throw std::invalid_argument(std::string(map_name) +
                                    ": expected a non-empty map");
      params.stochastic_map = std::move(map);
    }
  }
  return params;
}

ConceptDriftParams parse_concept_drift_params(const FieldLookup& field) {
  return parse_concept_drift_params(field, {});
}

BrowserHistoryParams parse_browser_history_params(const FieldLookup& field) {
  return parse_browser_history_params(field, {});
}

BrowserHistoryParams parse_browser_history_params(
    const FieldLookup& field, const FieldPresence& present) {
  BrowserHistoryParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (!supplied("browser_history_variant"))
    throw std::invalid_argument("browser_history_variant: expected chrome_history or firefox_history");
  const auto variant = require("browser_history_variant");
  if (variant == "chrome" || variant == "chrome_history")
    params.variant = BrowserHistoryVariant::kChrome;
  else if (variant == "firefox" || variant == "firefox_history")
    params.variant = BrowserHistoryVariant::kFirefox;
  else
    throw std::invalid_argument(
        "browser_history_variant: expected chrome_history or firefox_history");
  if (!supplied("browser_history_path"))
    throw std::invalid_argument("browser_history_path: expected a value");
  params.history_path = require("browser_history_path");
  if (supplied("browser_history_max_events")) {
    params.max_events = parse_positive_size(
        require("browser_history_max_events"), "browser_history_max_events");
    if (params.max_events > 10'000'000)
      throw std::invalid_argument(
          "browser_history_max_events must be in [1, 10000000]");
  }
  return params;
}

WindowsEventLogParams parse_windows_event_log_params(const FieldLookup& field) {
  return parse_windows_event_log_params(field, {});
}

WindowsEventLogParams parse_windows_event_log_params(
    const FieldLookup& field, const FieldPresence& present) {
  WindowsEventLogParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (!supplied("windows_events_path"))
    throw std::invalid_argument("windows_events_path: expected a value");
  params.path = require("windows_events_path");
  if (supplied("windows_events_max_events")) {
    params.max_events = parse_positive_size(
        require("windows_events_max_events"), "windows_events_max_events");
    if (params.max_events > 10'000'000)
      throw std::invalid_argument(
          "windows_events_max_events must be in [1, 10000000]");
  }
  return params;
}

RepositoryHistoryOptions parse_repository_history_params(
    const FieldLookup& field) {
  return parse_repository_history_params(field, {});
}

RepositoryHistoryOptions parse_repository_history_params(
    const FieldLookup& field, const FieldPresence& present) {
  RepositoryHistoryOptions params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  params.owner = require("repository_owner");
  params.repository = require("repository_name");
  if (supplied("repository_api_base_url"))
    params.api_base_url = require("repository_api_base_url");
  const auto limit = [&](std::string_view name, std::size_t& target,
                         std::size_t maximum) {
    if (!supplied(name)) return;
    target = parse_positive_size(require(name), name);
    if (target > maximum)
      throw std::invalid_argument(std::string(name) + " exceeds its limit");
  };
  limit("repository_max_pages", params.max_pages, 10'000);
  limit("repository_max_issues", params.max_issues, 1'000'000);
  limit("repository_max_events", params.max_events, 10'000'000);
  return params;
}

WorkflowHistoryOptions parse_workflow_history_params(const FieldLookup& field) {
  return parse_workflow_history_params(field, {});
}
WorkflowHistoryOptions parse_workflow_history_params(
    const FieldLookup& field, const FieldPresence& present) {
  WorkflowHistoryOptions params;
  const bool supplied = present ? present("workflow_max_events")
                                : !field("workflow_max_events").empty();
  if (supplied) {
    params.max_events = parse_positive_size(field("workflow_max_events"),
                                            "workflow_max_events");
    if (params.max_events > 10'000'000)
      throw std::invalid_argument("workflow_max_events must be in [1,10000000]");
  }
  return params;
}

EnterpriseHistoryOptions parse_enterprise_history_params(const FieldLookup& field) {
  return parse_enterprise_history_params(field, {});
}
EnterpriseHistoryOptions parse_enterprise_history_params(
    const FieldLookup& field, const FieldPresence& present) {
  EnterpriseHistoryOptions params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto variant = field("enterprise_variant");
  if (variant == "order_to_cash") params.variant = EnterpriseHistoryVariant::kOrderToCash;
  else if (variant == "accounting") params.variant = EnterpriseHistoryVariant::kAccounting;
  else throw std::invalid_argument("enterprise_variant: expected order_to_cash or accounting");
  if (supplied("enterprise_max_events")) {
    params.max_events = parse_positive_size(field("enterprise_max_events"), "enterprise_max_events");
    if (params.max_events > 10'000'000)
      throw std::invalid_argument("enterprise_max_events must be in [1,10000000]");
  }
  return params;
}
CommunicationHistoryOptions parse_communication_history_params(const FieldLookup& field) { return parse_communication_history_params(field, {}); }
CommunicationHistoryOptions parse_communication_history_params(const FieldLookup& field, const FieldPresence& present) {
  CommunicationHistoryOptions params;
  const auto supplied = [&](std::string_view name) { return present ? present(name) : !field(name).empty(); };
  const auto variant = field("communication_variant");
  if (variant == "mailbox") params.variant = CommunicationHistoryVariant::kMailbox;
  else if (variant == "calendar") params.variant = CommunicationHistoryVariant::kCalendar;
  else throw std::invalid_argument("communication_variant: expected mailbox or calendar");
  if (supplied("communication_include_reminders")) params.include_reminders = parse_boolean(field("communication_include_reminders"), "communication_include_reminders");
  if (supplied("communication_current_time")) params.current_time = field("communication_current_time");
  if (supplied("communication_max_items")) { params.max_items = parse_positive_size(field("communication_max_items"), "communication_max_items"); if (params.max_items > 1'000'000) throw std::invalid_argument("communication_max_items exceeds 1000000"); }
  if (supplied("communication_max_events")) { params.max_events = parse_positive_size(field("communication_max_events"), "communication_max_events"); if (params.max_events > 10'000'000) throw std::invalid_argument("communication_max_events exceeds 10000000"); }
  return params;
}

ConceptDriftParams parse_concept_drift_params(const FieldLookup& field,
                                             const FieldPresence& present) {
  ConceptDriftParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("drift_variant")) {
    std::string variant(require("drift_variant"));
    std::transform(variant.begin(), variant.end(), variant.begin(),
                   [](unsigned char c) {
                     return static_cast<char>(std::tolower(c));
                   });
    if (variant != "bose")
      throw std::invalid_argument("drift_variant: expected bose");
    params.variant = ConceptDriftVariant::kBose;
  }
  if (supplied("drift_sub_log_size"))
    params.sub_log_size = parse_positive_size(require("drift_sub_log_size"), "drift_sub_log_size");
  if (supplied("drift_window_size"))
    params.window_size = parse_positive_size(require("drift_window_size"), "drift_window_size");
  if (supplied("drift_num_permutations")) {
    // 0 passes: pm4py's BOSE on an upload frame takes it (no window tested
    // returns, a tested one divides by zero); the EventLog detector refuses it.
    params.num_permutations = parse_nonnegative_size(require("drift_num_permutations"), "drift_num_permutations");
    if (params.num_permutations > 1'000'000)
      throw std::invalid_argument("drift_num_permutations must be in [0, 1000000]");
  }
  if (supplied("drift_threshold")) {
    params.threshold = parse_finite_double(require("drift_threshold"), "drift_threshold");
  }
  if (supplied("drift_max_no_change_points"))
    params.max_no_change_points = parse_nonnegative_size(require("drift_max_no_change_points"), "drift_max_no_change_points");
  if (supplied("drift_seed"))
    params.seed = parse_nonnegative_u64(require("drift_seed"), "drift_seed");
  if (supplied("drift_include_timestamps"))
    params.include_timestamps = parse_boolean(require("drift_include_timestamps"), "drift_include_timestamps");
  if (supplied("drift_activity_attribute"))
    params.activity_attribute = require("drift_activity_attribute");
  if (supplied("drift_timestamp_attribute"))
    params.timestamp_attribute = require("drift_timestamp_attribute");
  if (supplied("drift_case_id_attribute"))
    params.case_id_attribute = require("drift_case_id_attribute");
  return params;
}

LogToTargetParams parse_log_to_target_params(const FieldLookup& field) {
  return parse_log_to_target_params(field, {});
}

LogToTargetParams parse_log_to_target_params(const FieldLookup& field,
                                             const FieldPresence& present) {
  LogToTargetParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("target_variant")) {
    const auto value = require("target_variant");
    if (value == "next_activity" || value == "NEXT_ACTIVITY") {
      params.variant = LogToTargetVariant::NEXT_ACTIVITY;
    } else if (value == "next_time" || value == "NEXT_TIME") {
      params.variant = LogToTargetVariant::NEXT_TIME;
    } else if (value == "remaining_time" || value == "REMAINING_TIME") {
      params.variant = LogToTargetVariant::REMAINING_TIME;
    } else {
      throw std::invalid_argument(
          "target_variant: expected next_activity, next_time, or remaining_time");
    }
  }
  if (supplied("target_activity_key"))
    params.activity_key = require("target_activity_key");
  if (supplied("target_timestamp_key"))
    params.timestamp_key = require("target_timestamp_key");
  if (supplied("target_enable_padding")) {
    params.enable_padding = parse_boolean(require("target_enable_padding"),
                                          "target_enable_padding");
  }
  if (supplied("target_pad_size")) {
    params.pad_size = parse_nonnegative_size(require("target_pad_size"),
                                             "target_pad_size");
    params.explicit_pad_size = true;
  }
  if (supplied("target_activities")) {
    const auto value = require("target_activities");
    params.activities = split_target_activities(value);
    params.explicit_activities = true;
    if (params.activities.empty())
      throw std::invalid_argument("target_activities: expected a non-empty list");
  }
  return params;
}

TrieParams parse_trie_params(const FieldLookup& field) {
  return parse_trie_params(field, {});
}

TrieParams parse_trie_params(const FieldLookup& field,
                             const FieldPresence& present) {
  TrieParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("trie_activity_key"))
    params.activity_key = require("trie_activity_key");
  if (supplied("trie_max_path_length")) {
    params.max_path_length = parse_nonnegative_size(
        require("trie_max_path_length"), "trie_max_path_length");
  }
  return params;
}

IntervalTreeParams parse_interval_tree_params(const FieldLookup& field) {
  return parse_interval_tree_params(field, {});
}

IntervalTreeParams parse_interval_tree_params(const FieldLookup& field,
                                              const FieldPresence& present) {
  IntervalTreeParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("interval_activity_key"))
    params.activity_key = require("interval_activity_key");
  if (supplied("interval_start_timestamp_key"))
    params.start_timestamp_key = require("interval_start_timestamp_key");
  if (supplied("interval_timestamp_key"))
    params.timestamp_key = require("interval_timestamp_key");
  if (supplied("interval_epsilon")) {
    params.epsilon = parse_finite_double(require("interval_epsilon"),
                                         "interval_epsilon");
    if (params.epsilon < 0.0)
      throw std::invalid_argument("interval_epsilon must be non-negative");
  }
  if (supplied("interval_filter_activity_couple")) {
    const auto parts = split_target_activities(
        require("interval_filter_activity_couple"));
    if (parts.size() != 2)
      throw std::invalid_argument(
          "interval_filter_activity_couple: expected two labels");
    params.filter_activity_couple = std::make_pair(parts[0], parts[1]);
  }
  if (supplied("interval_query_point")) {
    params.query_point = parse_finite_double(require("interval_query_point"),
                                             "interval_query_point");
  }
  const bool query_start = supplied("interval_query_start");
  const bool query_end = supplied("interval_query_end");
  if (query_start != query_end)
    throw std::invalid_argument(
        "interval query range requires both start and end");
  if (query_start) {
    const double start = parse_finite_double(require("interval_query_start"),
                                             "interval_query_start");
    const double end = parse_finite_double(require("interval_query_end"),
                                           "interval_query_end");
    if (start > end)
      throw std::invalid_argument(
          "interval_query_start must not exceed interval_query_end");
    params.query_range = std::make_pair(start, end);
  }
  return params;
}

CaseRelationsParams parse_case_relations_params(const FieldLookup& field) {
  return parse_case_relations_params(field, {});
}

CaseRelationsParams parse_case_relations_params(const FieldLookup& field,
                                                const FieldPresence& present) {
  CaseRelationsParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("merge_variant")) {
    const auto value = require("merge_variant");
    if (value != "pandas" && value != "PANDAS")
      throw std::invalid_argument("merge_variant: expected pandas");
    params.variant = CaseRelationsVariant::kPandas;
  }
  if (supplied("merge_timestamp_key"))
    params.timestamp_key = require("merge_timestamp_key");
  if (supplied("merge_case_id_key"))
    params.case_id_key = require("merge_case_id_key");
  if (supplied("merge_left_column"))
    params.relation_left_column = require("merge_left_column");
  if (supplied("merge_right_column"))
    params.relation_right_column = require("merge_right_column");
  const auto assign_suffix = [&](std::string_view field_name,
                                 std::string& target,
                                 std::string_view selector_name) {
    if (!supplied(field_name)) return;
    const auto value = field(field_name);
    if (value.empty() && !supplied(selector_name))
      throw std::invalid_argument(std::string(field_name) +
                                  ": expected a value unless " +
                                  std::string(selector_name) +
                                  " is supplied");
    target = value;
  };
  assign_suffix("merge_left_suffix", params.left_suffix,
                "merge_left_column");
  assign_suffix("merge_right_suffix", params.right_suffix,
                "merge_right_column");
  if ((params.relation_left_column.empty() && params.left_suffix.empty()) ||
      (params.relation_right_column.empty() && params.right_suffix.empty()))
    throw std::invalid_argument(
        "relation selectors require non-empty default suffixes");
  const auto relation_left_name =
      params.relation_left_column.empty()
          ? params.case_id_key + params.left_suffix
          : params.relation_left_column;
  const auto relation_right_name =
      params.relation_right_column.empty()
          ? params.case_id_key + params.right_suffix
          : params.relation_right_column;
  if (relation_left_name == relation_right_name)
    throw std::invalid_argument("merge relation columns must differ");
  return params;
}

LinkAnalysisParams parse_link_analysis_params(const FieldLookup& field) {
  return parse_link_analysis_params(field, {});
}

LinkAnalysisParams parse_link_analysis_params(const FieldLookup& field,
                                              const FieldPresence& present) {
  LinkAnalysisParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  const auto assign_string = [&](std::string_view name, std::string& target) {
    if (supplied(name)) target = require(name);
  };
  assign_string("link_analysis_out_column", params.out_column);
  assign_string("link_analysis_in_column", params.in_column);
  assign_string("link_analysis_sorting_column", params.sorting_column);
  assign_string("link_analysis_index_column", params.index_column);
  if (supplied("link_analysis_look_forward"))
    params.look_forward = parse_boolean(
        require("link_analysis_look_forward"), "link_analysis_look_forward");
  if (supplied("link_analysis_keep_first_occurrence"))
    params.keep_first_occurrence = parse_boolean(
        require("link_analysis_keep_first_occurrence"),
        "link_analysis_keep_first_occurrence");
  if (supplied("link_analysis_propagate"))
    params.propagate = parse_boolean(require("link_analysis_propagate"),
                                     "link_analysis_propagate");
  if (supplied("link_analysis_max_links"))
    params.max_links = parse_positive_size(require("link_analysis_max_links"),
                                           "link_analysis_max_links");
  return params;
}

TimestampInterleavingsParams parse_timestamp_interleavings_params(
    const FieldLookup& field) {
  return parse_timestamp_interleavings_params(field, {});
}

TimestampInterleavingsParams parse_timestamp_interleavings_params(
    const FieldLookup& field, const FieldPresence& present) {
  TimestampInterleavingsParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("interleavings_timestamp_key"))
    params.timestamp_key = require("interleavings_timestamp_key");
  if (supplied("interleavings_max_results"))
    params.max_interleavings = parse_positive_size(
        require("interleavings_max_results"), "interleavings_max_results");
  return params;
}

RandomTreeParams parse_random_tree_params(const FieldLookup& field) {
  return parse_random_tree_params(field, {});
}

RandomTreeParams parse_random_tree_params(const FieldLookup& field,
                                          const FieldPresence& present) {
  RandomTreeParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("random_tree_variant")) {
    const auto value = require("random_tree_variant");
    if (value == "basic") {
      params.variant = RandomTreeVariant::kBasic;
    } else if (value == "ptandloggenerator" || value == "pt_and_log_generator" ||
               value == "ptandlog") {
      params.variant = RandomTreeVariant::kPtAndLogGenerator;
    } else {
      throw std::invalid_argument(
          "random_tree_variant: expected basic or ptandloggenerator");
    }
  }
  if (supplied("random_tree_rec_depth"))
    params.rec_depth = parse_nonnegative_size(require("random_tree_rec_depth"),
                                              "random_tree_rec_depth");
  if (supplied("random_tree_min_rec_depth"))
    params.min_rec_depth = parse_nonnegative_size(
        require("random_tree_min_rec_depth"), "random_tree_min_rec_depth");
  if (supplied("random_tree_max_rec_depth"))
    params.max_rec_depth = parse_nonnegative_size(
        require("random_tree_max_rec_depth"), "random_tree_max_rec_depth");
  if (supplied("random_tree_prob_leaf")) {
    params.prob_leaf = parse_finite_double(require("random_tree_prob_leaf"),
                                           "random_tree_prob_leaf");
    if (params.prob_leaf < 0.0 || params.prob_leaf > 1.0)
      throw std::invalid_argument("random_tree_prob_leaf must be in [0,1]");
  }
  if (supplied("random_tree_seed"))
    params.seed = static_cast<std::uint64_t>(
        parse_nonnegative_size(require("random_tree_seed"),
                               "random_tree_seed"));
  if (supplied("random_tree_activities")) {
    params.activities = split_target_activities(
        require("random_tree_activities"));
    if (params.activities.empty())
      throw std::invalid_argument("random_tree_activities: expected labels");
  }
  if (supplied("random_tree_mode"))
    params.mode = parse_nonnegative_size(require("random_tree_mode"),
                                         "random_tree_mode");
  if (supplied("random_tree_min"))
    params.min = parse_nonnegative_size(require("random_tree_min"),
                                        "random_tree_min");
  if (supplied("random_tree_max"))
    params.max = parse_nonnegative_size(require("random_tree_max"),
                                        "random_tree_max");
  const auto parse_probability = [&](std::string_view field,
                                     double& destination) {
    if (!supplied(field)) return;
    destination = parse_finite_double(require(field), field);
    if (destination < 0.0 || destination > 1.0)
      throw std::invalid_argument(std::string(field) + " must be in [0,1]");
  };
  parse_probability("random_tree_sequence", params.sequence);
  parse_probability("random_tree_choice", params.choice);
  parse_probability("random_tree_parallel", params.parallel);
  parse_probability("random_tree_loop", params.loop);
  parse_probability("random_tree_or", params.or_probability);
  parse_probability("random_tree_silent", params.silent);
  parse_probability("random_tree_duplicate", params.duplicate);
  if (supplied("random_tree_no_models"))
    params.no_models = parse_nonnegative_size(require("random_tree_no_models"),
                                              "random_tree_no_models");
  return params;
}

LogToFeaturesParams parse_log_to_features_params(const FieldLookup& field) {
  return parse_log_to_features_params(field, {});
}

LogToFeaturesParams parse_log_to_features_params(const FieldLookup& field,
                                                 const FieldPresence& present) {
  LogToFeaturesParams params;
  const auto key_for = [&](std::string_view suffix) {
    const std::string plural = "features_" + std::string(suffix);
    const std::string singular = "feature_" + std::string(suffix);
    if (present) {
      if (present(plural)) return plural;
      if (present(singular)) return singular;
    } else {
      if (!field(plural).empty()) return plural;
      if (!field(singular).empty()) return singular;
    }
    return plural;
  };
  const auto supplied = [&](std::string_view suffix) {
    const auto k = key_for(suffix);
    return present ? present(k) : !field(k).empty();
  };
  const auto require = [&](std::string_view suffix) {
    const auto k = key_for(suffix);
    const auto v = field(k);
    if (v.empty()) throw std::invalid_argument(k + ": expected a value");
    return v;
  };
  if (supplied("variant")) {
    const auto v = require("variant");
    if (v == "event" || v == "event_based") params.variant = LogToFeaturesVariant::EVENT_BASED;
    else if (v == "trace" || v == "trace_based") params.variant = LogToFeaturesVariant::TRACE_BASED;
    else if (v == "temporal") params.variant = LogToFeaturesVariant::TEMPORAL;
    else throw std::invalid_argument("features_variant: unknown variant '" + v + "'");
  }
  auto assign_string = [&](std::string_view suffix, std::string& out) {
    if (supplied(suffix)) out = require(suffix);
  };
  assign_string("activity_key", params.activity_key);
  if (supplied("case_id_key")) params.case_id_key = require("case_id_key");
  assign_string("timestamp_key", params.timestamp_key);
  assign_string("start_timestamp_key", params.start_timestamp_key);
  assign_string("resource_key", params.resource_key);
  const auto assign_destination = [&](std::string_view suffix, std::string& out) {
    if (supplied(suffix)) out = field(key_for(suffix));
  };
  assign_destination("arrival_rate", params.arrival_rate);
  assign_destination("finish_rate", params.finish_rate);
  assign_destination("service_time", params.service_time);
  assign_destination("waiting_time", params.waiting_time);
  assign_destination("sojourn_time", params.sojourn_time);
  assign_destination("diff_start_end", params.diff_start_end);
  assign_string("grouper_freq", params.grouper_freq);
  if (supplied("window_seconds")) {
    params.window_seconds = parse_finite_double(require("window_seconds"), key_for("window_seconds"));
    if (params.window_seconds <= 0.0) throw std::invalid_argument("features_window_seconds must be positive");
    if (!supplied("grouper_freq")) params.grouper_freq.clear();
  }
  if (supplied("default_not_present"))
    params.default_not_present = parse_finite_double(require("default_not_present"), key_for("default_not_present"));
  const bool calendar_temporal = params.variant == LogToFeaturesVariant::TEMPORAL && !params.grouper_freq.empty();
  const auto parse_list = [&](std::string_view suffix, std::vector<std::string>& out, bool allow_empty = false) {
    if (!supplied(suffix)) return;
    const auto k = key_for(suffix);
    if (allow_empty && field(k).empty()) { out.clear(); return; }
    try { out = split_target_activities(require(suffix)); }
    catch (const std::invalid_argument& e) {
      throw std::invalid_argument(k + ": " + e.what());
    }
    if (out.empty() && !calendar_temporal) throw std::invalid_argument(k + ": expected a non-empty list");
  };
  params.event_string_attributes_supplied = supplied("event_string_attributes");
  params.event_numeric_attributes_supplied = supplied("event_numeric_attributes");
  params.feature_names_supplied = supplied("feature_names");
  params.case_string_attributes_supplied = supplied("case_string_attributes");
  params.case_numeric_attributes_supplied = supplied("case_numeric_attributes");
  params.event_successor_attributes_supplied = supplied("event_successor_attributes");
  const bool attribute_based = params.variant != LogToFeaturesVariant::TEMPORAL || calendar_temporal;
  parse_list("event_string_attributes", params.event_string_attributes, attribute_based);
  parse_list("event_numeric_attributes", params.event_numeric_attributes, attribute_based);
  parse_list("case_string_attributes", params.case_string_attributes, attribute_based);
  parse_list("case_numeric_attributes", params.case_numeric_attributes, attribute_based);
  parse_list("event_attributes", params.event_attributes, calendar_temporal);
  parse_list("case_attributes", params.case_attributes, calendar_temporal);
  if (attribute_based && params.feature_names_supplied) {
    const auto text = field(key_for("feature_names"));
    if (!text.empty()) {
      std::string token;
      bool escaped = false, empty_name = false;
      const auto flush = [&]() { params.feature_names.push_back(token); token.clear(); empty_name = false; };
      for (const char ch : text) {
        if (escaped) {
          if (ch == 'e' && token.empty() && !empty_name) empty_name = true;
          else if ((ch == ',' || ch == '\\') && !empty_name) token += ch;
          else throw std::invalid_argument("features_feature_names: invalid escape");
          escaped = false;
        } else if (ch == ',') flush();
        else if (empty_name) throw std::invalid_argument("features_feature_names: empty-name escape must occupy its own element");
        else if (ch == '\\') escaped = true;
        else token += ch;
      }
      if (escaped) throw std::invalid_argument("features_feature_names: dangling escape");
      flush();
    }
  } else parse_list("feature_names", params.feature_names);
  parse_list("event_successor_attributes", params.event_successor_attributes, attribute_based);
  auto assign_bool = [&](std::string_view suffix, bool& out) {
    if (supplied(suffix)) out = parse_boolean(require(suffix), key_for(suffix));
  };
  assign_bool("enable_activity_def_representation", params.enable_activity_def_representation);
  assign_bool("enable_succ_def_representation", params.enable_succ_def_representation);
  assign_bool("enable_all_extra_features", params.enable_all_extra_features);
  params.enable_case_duration_supplied = supplied("enable_case_duration");
  assign_bool("enable_case_duration", params.enable_case_duration);
  assign_bool("add_case_identifier_column", params.add_case_identifier_column);
  params.enable_times_from_first_occurrence_supplied = supplied("enable_times_from_first_occurrence");
  assign_bool("enable_times_from_first_occurrence", params.enable_times_from_first_occurrence);
  params.enable_times_from_last_occurrence_supplied = supplied("enable_times_from_last_occurrence");
  assign_bool("enable_times_from_last_occurrence", params.enable_times_from_last_occurrence);
  params.enable_direct_paths_times_last_occ_supplied = supplied("enable_direct_paths_times_last_occ");
  assign_bool("enable_direct_paths_times_last_occ", params.enable_direct_paths_times_last_occ);
  params.enable_indirect_paths_times_last_occ_supplied = supplied("enable_indirect_paths_times_last_occ");
  assign_bool("enable_indirect_paths_times_last_occ", params.enable_indirect_paths_times_last_occ);
  params.enable_work_in_progress_supplied = supplied("enable_work_in_progress");
  assign_bool("enable_work_in_progress", params.enable_work_in_progress);
  params.enable_resource_workload_supplied = supplied("enable_resource_workload");
  assign_bool("enable_resource_workload", params.enable_resource_workload);
  params.enable_first_last_activity_index_supplied = supplied("enable_first_last_activity_index");
  assign_bool("enable_first_last_activity_index", params.enable_first_last_activity_index);
  params.enable_max_concurrent_events_supplied = supplied("enable_max_concurrent_events");
  assign_bool("enable_max_concurrent_events", params.enable_max_concurrent_events);
  params.enable_max_concurrent_events_per_activity_supplied = supplied("enable_max_concurrent_events_per_activity");
  assign_bool("enable_max_concurrent_events_per_activity", params.enable_max_concurrent_events_per_activity);
  if (supplied("epsilon")) {
    params.epsilon = parse_finite_double(require("epsilon"), key_for("epsilon"));
    if (params.epsilon < 0.0) throw std::invalid_argument("features_epsilon must be non-negative");
  }
  if (supplied("min_num_different_string_values"))
    params.min_num_different_string_values = parse_nonnegative_size(require("min_num_different_string_values"), key_for("min_num_different_string_values"));
  if (supplied("max_num_different_string_values"))
    params.max_num_different_string_values = parse_nonnegative_size(require("max_num_different_string_values"), key_for("max_num_different_string_values"));
  if (params.variant != LogToFeaturesVariant::TRACE_BASED && !calendar_temporal &&
      params.min_num_different_string_values > params.max_num_different_string_values)
    throw std::invalid_argument("features string cardinality bounds are inverted");
  return params;
}

EmbeddingParams parse_embedding_params(const FieldLookup& field) {
  return parse_embedding_params(field, {});
}

EmbeddingParams parse_embedding_params(const FieldLookup& field,
                                       const FieldPresence& present) {
  EmbeddingParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("embedding_variant")) {
    const auto value = require("embedding_variant");
    if (value == "cases" || value == "cases_transformers" ||
        value == "CASES_TRANSFORMERS") {
      params.variant = EmbeddingVariant::CASES_TRANSFORMERS;
    } else if (value == "events" || value == "events_transformers" ||
               value == "EVENTS_TRANSFORMERS") {
      params.variant = EmbeddingVariant::EVENTS_TRANSFORMERS;
    } else {
      throw std::invalid_argument(
          "embedding_variant: expected cases or events");
    }
  }
  if (supplied("embedding_provider")) {
    const auto value = require("embedding_provider");
    if (value == "hashing" || value == "HASHING") {
      params.provider = EmbeddingProvider::HASHING;
    } else if (value == "transformer" || value == "TRANSFORMER") {
      params.provider = EmbeddingProvider::TRANSFORMER;
    } else {
      throw std::invalid_argument(
          "embedding_provider: expected hashing or transformer");
    }
  }
  if (supplied("embedding_model"))
    params.embedding_model = require("embedding_model");
  if (supplied("embedding_attribute_key"))
    params.attribute_key = require("embedding_attribute_key");
  if (supplied("embedding_event_id_key"))
    params.event_id_key = require("embedding_event_id_key");
  if (supplied("embedding_dimensions")) {
    params.dimensions = parse_nonnegative_size(require("embedding_dimensions"),
                                               "embedding_dimensions");
    if (params.dimensions == 0 &&
        params.provider != EmbeddingProvider::TRANSFORMER)
      throw std::invalid_argument(
          "embedding_dimensions: zero requires transformer provider");
  }
  if (supplied("embedding_max_items"))
    params.max_items = parse_positive_size(require("embedding_max_items"),
                                           "embedding_max_items");
  if (supplied("embedding_keep_cases"))
    params.keep_cases = parse_boolean(require("embedding_keep_cases"),
                                      "embedding_keep_cases");
  return params;
}

LabelSplittingParams parse_label_splitting_params(const FieldLookup& field) {
  return parse_label_splitting_params(field, {});
}

LabelSplittingParams parse_label_splitting_params(const FieldLookup& field,
                                                  const FieldPresence& present) {
  LabelSplittingParams params;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty()) throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("label_splitting_variant")) {
    const auto value = require("label_splitting_variant");
    if (value != "contextual") throw std::invalid_argument("label_splitting_variant: unknown variant '" + value + "'");
    params.variant = LabelSplittingVariant::CONTEXTUAL;
  }
  const auto assign_string = [&](std::string_view name, std::string& out) {
    if (supplied(name)) out = require(name);
  };
  assign_string("label_splitting_activity_key", params.activity_key);
  assign_string("label_splitting_target_key", params.target_key);
  // Round KE: pm4py's target defaults to concept:name, also when the
  // request names the literal attribute `activity` as its activity key.
  if (!supplied("label_splitting_target_key")) params.target_key = "concept:name";
  // Round CR: an empty suffix is pm4py's too (labels "a0", "a1").
  if (supplied("label_splitting_activities_suffix")) params.activities_suffix = field("label_splitting_activities_suffix");
  if (supplied("label_splitting_prefix_length"))
    params.prefix_length = parse_nonnegative_size(require("label_splitting_prefix_length"), "label_splitting_prefix_length");
  if (supplied("label_splitting_suffix_length"))
    params.suffix_length = parse_nonnegative_size(require("label_splitting_suffix_length"), "label_splitting_suffix_length");
  if (supplied("label_splitting_min_edge_weight"))
    params.min_edge_weight = parse_finite_double(require("label_splitting_min_edge_weight"), "label_splitting_min_edge_weight");
  if (supplied("label_splitting_target_activities")) {
    params.target_activities = split_target_activities(require("label_splitting_target_activities"));
    if (params.target_activities.empty()) throw std::invalid_argument("label_splitting_target_activities: expected a non-empty list");
    const std::set<std::string> unique(params.target_activities.begin(), params.target_activities.end());
    if (unique.size() != params.target_activities.size()) throw std::invalid_argument("label_splitting_target_activities: duplicate activity");
  }
  return params;
}

ILPMinerOptions parse_ilp_miner_params(const FieldLookup& field) {
  return parse_ilp_miner_params(field, {});
}

ILPMinerOptions parse_ilp_miner_params(const FieldLookup& field,
                                       const FieldPresence& present) {
  ILPMinerOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty()) {
      throw std::invalid_argument(std::string(name) + ": expected a value");
    }
    return value;
  };
  if (supplied("ilp_activity_key")) {
    options.activity_key = require("ilp_activity_key");
  }
  if (supplied("ilp_artificial_start_activity")) {
    options.artificial_start_activity =
        require("ilp_artificial_start_activity");
  }
  if (supplied("ilp_artificial_end_activity")) {
    options.artificial_end_activity = require("ilp_artificial_end_activity");
  }
  if (supplied("ilp_alpha")) {
    options.alpha = parse_finite_double(require("ilp_alpha"), "ilp_alpha");
    if (options.alpha < 0.0 || options.alpha > 1.0)
      throw std::invalid_argument("ilp_alpha must be in [0,1]");
  }
  if (supplied("ilp_causal_relation")) {
    options.causal_relation = parse_ilp_causal_relation(
        require("ilp_causal_relation"), "ilp_causal_relation");
  }
  if (supplied("ilp_noise_threshold")) {
    const auto value = require("ilp_noise_threshold");
    options.noise_threshold = parse_finite_double(value, "ilp_noise_threshold");
    if (options.noise_threshold < 0.0 || options.noise_threshold > 1.0) {
      throw std::invalid_argument("ilp_noise_threshold must be in [0,1]");
    }
  }
  if (supplied("ilp_max_nodes")) {
    options.max_nodes = parse_positive_size(require("ilp_max_nodes"),
                                             "ilp_max_nodes");
  }
  return options;
}

GeneticMinerOptions parse_genetic_miner_params(const FieldLookup& field) {
  return parse_genetic_miner_params(field, {});
}

GeneticMinerOptions parse_genetic_miner_params(
    const FieldLookup& field, const FieldPresence& present) {
  GeneticMinerOptions options;
  // Server and CLI requests use the pm4py discover_petri_net_genetic wrapper
  // defaults (population 500, 100 generations, elitism 0.01, crossover 1.0,
  // mutation 0.01, tournament sample 5); the candidate bound admits the whole
  // default search (500 initial + 100 x 500). The library options keep the
  // smaller native defaults.
  options.population_size = 500;
  options.generations = 100;
  options.elitism_rate = 0.01;
  options.crossover_rate = 1.0;
  options.mutation_rate = 0.01;
  options.elitism_min_sample = 5;
  options.max_states = 50500;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("genetic_activity_key"))
    options.activity_key = require("genetic_activity_key");
  if (supplied("genetic_timestamp_key"))
    options.timestamp_key = require("genetic_timestamp_key");
  if (supplied("genetic_case_id_key"))
    options.case_id_key = require("genetic_case_id_key");
  if (supplied("genetic_seed"))
    options.seed = parse_nonnegative_u64(require("genetic_seed"),
                                         "genetic_seed");
  if (supplied("genetic_population_size")) {
    options.population_size = parse_positive_size(
        require("genetic_population_size"), "genetic_population_size");
    if (options.population_size < 2)
      throw std::invalid_argument(
          "genetic_population_size: expected at least 2");
  }
  if (supplied("genetic_generations"))
    options.generations = parse_nonnegative_size(
        require("genetic_generations"), "genetic_generations");
  const auto rate = [&](std::string_view name, double& destination) {
    if (!supplied(name)) return;
    destination = parse_finite_double(require(name), name);
    if (destination < 0.0 || destination > 1.0)
      throw std::invalid_argument(std::string(name) + ": expected 0 <= value <= 1");
  };
  rate("genetic_elitism_rate", options.elitism_rate);
  rate("genetic_crossover_rate", options.crossover_rate);
  rate("genetic_mutation_rate", options.mutation_rate);
  if (supplied("genetic_elitism_min_sample")) {
    options.elitism_min_sample = parse_positive_size(
        require("genetic_elitism_min_sample"),
        "genetic_elitism_min_sample");
  }
  if (supplied("genetic_max_activities")) {
    options.max_activities = parse_positive_size(
        require("genetic_max_activities"), "genetic_max_activities");
  }
  if (supplied("genetic_max_states")) {
    options.max_states = parse_positive_size(require("genetic_max_states"),
                                             "genetic_max_states");
  }
  // A default tournament sample shrinks to fit a small explicit population.
  if (!supplied("genetic_elitism_min_sample") &&
      options.elitism_min_sample >= options.population_size)
    options.elitism_min_sample = options.population_size - 1;
  if (options.elitism_min_sample >= options.population_size)
    throw std::invalid_argument(
        "genetic_elitism_min_sample: must be smaller than population size");
  return options;
}

TraceVariantQueryOptions parse_trace_variant_query_params(
    const FieldLookup& field) {
  return parse_trace_variant_query_params(field, {});
}

TraceVariantQueryOptions parse_trace_variant_query_params(
    const FieldLookup& field, const FieldPresence& present) {
  TraceVariantQueryOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("tvq_variant")) {
    const auto value = require("tvq_variant");
    if (value == "laplace")
      options.variant = TraceVariantQueryVariant::kLaplace;
    else if (value == "sacofa")
      options.variant = TraceVariantQueryVariant::kSacofa;
    else
      throw std::invalid_argument("tvq_variant: expected laplace or sacofa");
  }
  if (supplied("tvq_epsilon")) {
    options.epsilon = parse_finite_double(require("tvq_epsilon"),
                                          "tvq_epsilon");
    if (options.epsilon <= 0.0)
      throw std::invalid_argument("tvq_epsilon must be positive");
  }
  if (supplied("tvq_k"))
    options.max_prefix_length = parse_nonnegative_size(
        require("tvq_k"), "tvq_k");
  if (supplied("tvq_p"))
    options.prune_threshold = static_cast<std::uint64_t>(
        parse_positive_size(require("tvq_p"), "tvq_p"));
  if (supplied("tvq_seed"))
    options.seed = static_cast<std::uint64_t>(
        parse_nonnegative_size(require("tvq_seed"), "tvq_seed"));
  if (supplied("tvq_secure_random"))
    options.secure_random = parse_boolean(require("tvq_secure_random"),
                                          "tvq_secure_random");
  if (supplied("tvq_max_output_traces"))
    options.max_output_traces = parse_nonnegative_size(
        require("tvq_max_output_traces"), "tvq_max_output_traces");
  if (supplied("tvq_max_output_variants"))
    options.max_output_variants = parse_nonnegative_size(
        require("tvq_max_output_variants"), "tvq_max_output_variants");
  return options;
}

PripelOptions parse_pripel_params(const FieldLookup& field) {
  return parse_pripel_params(field, {});
}

PripelOptions parse_pripel_params(const FieldLookup& field,
                                  const FieldPresence& present) {
  PripelOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("pripel_epsilon")) {
    options.epsilon = parse_finite_double(require("pripel_epsilon"),
                                          "pripel_epsilon");
    if (options.epsilon <= 0.0)
      throw std::invalid_argument("pripel_epsilon must be positive");
  }
  if (supplied("pripel_blocklist")) {
    options.blocklist = split_target_activities(require("pripel_blocklist"));
    if (options.blocklist.empty())
      throw std::invalid_argument("pripel_blocklist: expected labels");
    const std::set<std::string> unique(options.blocklist.begin(),
                                       options.blocklist.end());
    if (unique.size() != options.blocklist.size())
      throw std::invalid_argument("pripel_blocklist: duplicate label");
  }
  if (supplied("pripel_seed"))
    options.seed = static_cast<std::uint64_t>(
        parse_nonnegative_size(require("pripel_seed"), "pripel_seed"));
  if (supplied("pripel_secure_random"))
    options.secure_random = parse_boolean(require("pripel_secure_random"),
                                          "pripel_secure_random");
  if (supplied("pripel_max_output_traces"))
    options.max_output_traces = parse_nonnegative_size(
        require("pripel_max_output_traces"), "pripel_max_output_traces");
  if (supplied("pripel_max_distance"))
    options.max_distance = parse_nonnegative_size(
        require("pripel_max_distance"), "pripel_max_distance");
  return options;
}

OrganizationalSnaOptions parse_organizational_sna_params(
    const FieldLookup& field) {
  return parse_organizational_sna_params(field, {});
}

OrganizationalSnaOptions parse_organizational_sna_params(
    const FieldLookup& field, const FieldPresence& present) {
  OrganizationalSnaOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("sna_variant")) {
    const auto value = require("sna_variant");
    if (value == "handover") options.variant = OrganizationalSnaVariant::kHandover;
    else if (value == "handover_pandas")
      options.variant = OrganizationalSnaVariant::kHandoverPandas;
    else if (value == "working_together" || value == "working-together")
      options.variant = OrganizationalSnaVariant::kWorkingTogether;
    else if (value == "working_together_pandas")
      options.variant = OrganizationalSnaVariant::kWorkingTogetherPandas;
    else if (value == "subcontracting")
      options.variant = OrganizationalSnaVariant::kSubcontracting;
    else if (value == "subcontracting_pandas")
      options.variant = OrganizationalSnaVariant::kSubcontractingPandas;
    else if (value == "jointactivities" || value == "joint_activities" ||
             value == "joint-activities")
      options.variant = OrganizationalSnaVariant::kJointActivities;
    else if (value == "jointactivities_pandas")
      options.variant = OrganizationalSnaVariant::kJointActivitiesPandas;
    else
      throw std::invalid_argument(
          "sna_variant: expected the four log variants or their _pandas variants");
  }
  if (supplied("sna_activity_attribute"))
    options.activity_attribute = require("sna_activity_attribute");
  if (supplied("sna_resource_attribute"))
    options.resource_attribute = require("sna_resource_attribute");
  if (supplied("sna_case_id_attribute"))
    options.case_id_attribute = require("sna_case_id_attribute");
  const auto default_case_id = [](const std::string& key) {
    return key.empty() || key == "case_id" || key == "case:id" ||
           key == "case:concept:name";
  };
  const auto case_id_variant = [&]() {
    return options.variant == OrganizationalSnaVariant::kHandoverPandas ||
           options.variant == OrganizationalSnaVariant::kWorkingTogetherPandas ||
           options.variant == OrganizationalSnaVariant::kSubcontractingPandas;
  };
  if (supplied("sna_case_id_attribute") &&
      !default_case_id(options.case_id_attribute) && !case_id_variant())
    throw std::invalid_argument(
        "sna_case_id_attribute requires a handover, working-together, or subcontracting pandas variant");
  if (supplied("sna_beta")) {
    options.beta = parse_finite_double(require("sna_beta"), "sna_beta");
    if (options.beta < 0.0 || options.beta > 1.0)
      throw std::invalid_argument("sna_beta must be in [0,1]");
  }
  if (supplied("sna_n"))
    options.n = parse_positive_size(require("sna_n"), "sna_n");
  if (supplied("sna_metric_normalization"))
    options.metric_normalization =
        parse_boolean(require("sna_metric_normalization"),
                      "sna_metric_normalization");
  if (supplied("sna_max_resources"))
    options.max_resources =
        parse_positive_size(require("sna_max_resources"), "sna_max_resources");
  if (supplied("sna_max_edges"))
    options.max_edges = parse_positive_size(require("sna_max_edges"),
                                             "sna_max_edges");
  return options;
}

NetworkAnalysisOptions parse_network_analysis_params(const FieldLookup& field) {
  return parse_network_analysis_params(field, {});
}

NetworkAnalysisOptions parse_network_analysis_params(const FieldLookup& field,
                                                     const FieldPresence& present) {
  NetworkAnalysisOptions options;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (v.empty()) throw std::invalid_argument(std::string(n) + ": expected a value"); return v; };
  if (supplied("network_analysis_variant")) {
    const auto value = require("network_analysis_variant");
    if (value != "dataframe" && value != "DATAFRAME")
      throw std::invalid_argument("network_analysis_variant: expected dataframe");
    options.variant = NetworkAnalysisVariant::kDataframe;
  }
  // Column selectors: a present empty value is the column named "".
  if (supplied("network_analysis_sorting_attribute")) options.sorting_attribute = field("network_analysis_sorting_attribute");
  if (supplied("network_analysis_timestamp_attribute")) options.timestamp_attribute = field("network_analysis_timestamp_attribute");
  if (supplied("network_analysis_source_node_attribute")) options.source_node_attribute = field("network_analysis_source_node_attribute");
  if (supplied("network_analysis_target_node_attribute")) options.target_node_attribute = field("network_analysis_target_node_attribute");
  if (supplied("network_analysis_edge_attribute")) options.edge_attribute = field("network_analysis_edge_attribute");
  if (supplied("network_analysis_edge_reference")) {
    const auto v = require("network_analysis_edge_reference");
    if (v == "_out") options.edge_reference = NetworkAnalysisEdgeReference::kOut;
    else if (v == "_in") options.edge_reference = NetworkAnalysisEdgeReference::kIn;
    else throw std::invalid_argument("network_analysis_edge_reference: expected _out or _in");
  }
  if (supplied("network_analysis_out_relation_attribute")) options.out_relation_attribute = field("network_analysis_out_relation_attribute");
  if (supplied("network_analysis_in_relation_attribute")) options.in_relation_attribute = field("network_analysis_in_relation_attribute");
  if (supplied("network_analysis_include_performance")) options.include_performance = parse_boolean(require("network_analysis_include_performance"), "network_analysis_include_performance");
  if (supplied("network_analysis_business_hours")) options.business_hours = parse_boolean(require("network_analysis_business_hours"), "network_analysis_business_hours");
  if (supplied("network_analysis_business_hour_slots")) options.business_hour_slots = parse_business_hour_slots(require("network_analysis_business_hour_slots"), "network_analysis_business_hour_slots");
  if (supplied("network_analysis_max_rows")) options.max_rows = parse_positive_size(require("network_analysis_max_rows"), "network_analysis_max_rows");
  if (supplied("network_analysis_max_values")) options.max_values = parse_positive_size(require("network_analysis_max_values"), "network_analysis_max_values");
  return options;
}

RoleDiscoveryOptions parse_role_discovery_params(const FieldLookup& field) {
  return parse_role_discovery_params(field, {});
}
RoleDiscoveryOptions parse_role_discovery_params(const FieldLookup& field,
                                                 const FieldPresence& present) {
  RoleDiscoveryOptions options;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (v.empty()) throw std::invalid_argument(std::string(n) + ": expected a value"); return v; };
  if (supplied("roles_variant")) {
    const auto value = require("roles_variant");
    if (value == "log" || value == "LOG") options.variant = RoleDiscoveryVariant::kLog;
    else if (value == "pandas" || value == "PANDAS") options.variant = RoleDiscoveryVariant::kPandas;
    else throw std::invalid_argument("roles_variant: expected log or pandas");
  }
  if (supplied("roles_activity_attribute"))
    options.activity_attribute = require("roles_activity_attribute");
  if (supplied("roles_resource_attribute"))
    options.resource_attribute = require("roles_resource_attribute");
  if (supplied("roles_threshold")) {
    options.threshold = parse_finite_double(require("roles_threshold"), "roles_threshold");
    if (options.threshold < 0 || options.threshold > 1) throw std::invalid_argument("roles_threshold must be in [0,1]");
  }
  if (supplied("roles_max_resources")) options.max_resources = parse_positive_size(require("roles_max_resources"), "roles_max_resources");
  if (supplied("roles_max_activities")) options.max_activities = parse_positive_size(require("roles_max_activities"), "roles_max_activities");
  return options;
}

ResourceProfilesOptions parse_resource_profiles_params(const FieldLookup& field) {
  return parse_resource_profiles_params(field, {});
}

ResourceProfilesOptions parse_resource_profiles_params(const FieldLookup& field,
                                                       const FieldPresence& present) {
  ResourceProfilesOptions options;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (v.empty()) throw std::invalid_argument(std::string(n) + ": expected a value"); return v; };
  if (supplied("resource_profiles_metric")) options.metric = resource_profile_metric_from_string(require("resource_profiles_metric"));
  if (supplied("resource_profiles_activity_attribute")) options.activity_attribute = require("resource_profiles_activity_attribute");
  if (supplied("resource_profiles_resource_attribute")) options.resource_attribute = require("resource_profiles_resource_attribute");
  if (supplied("resource_profiles_timestamp_attribute")) options.timestamp_attribute = require("resource_profiles_timestamp_attribute");
  if (supplied("resource_profiles_start_timestamp_attribute")) options.start_timestamp_attribute = require("resource_profiles_start_timestamp_attribute");
  if (supplied("resource_profiles_case_id_attribute")) options.case_id_attribute = require("resource_profiles_case_id_attribute");
  if (supplied("resource_profiles_t1")) options.t1 = require("resource_profiles_t1");
  if (supplied("resource_profiles_t2")) options.t2 = require("resource_profiles_t2");
  // Selected values: a supplied empty value selects the literal empty
  // resource or activity; an omitted one means every value.
  if (supplied("resource_profiles_resource")) {
    options.resource = std::string(field("resource_profiles_resource"));
    options.resource_given = true;
  }
  if (supplied("resource_profiles_activity")) {
    options.activity = std::string(field("resource_profiles_activity"));
    options.activity_given = true;
  }
  if (supplied("resource_profiles_resource2")) {
    options.resource2 = std::string(field("resource_profiles_resource2"));
    options.resource2_given = true;
  }
  if (supplied("resource_profiles_max_resources")) options.max_resources = parse_positive_size(require("resource_profiles_max_resources"), "resource_profiles_max_resources");
  if (supplied("resource_profiles_max_rows")) options.max_rows = parse_positive_size(require("resource_profiles_max_rows"), "resource_profiles_max_rows");
  if (options.metric == ResourceProfileMetric::kAverageWorkload && options.t2.empty()) throw std::invalid_argument("resource_profiles_t2: required for average_workload");
  if (options.metric == ResourceProfileMetric::kMultitasking && (options.t1.empty() || options.t2.empty())) throw std::invalid_argument("resource_profiles_t1/t2: required for multitasking");
  if (options.metric == ResourceProfileMetric::kInteractionTwoResources && (!options.resource_given || !options.resource2_given)) throw std::invalid_argument("resource_profiles_resource/resource2: required for interaction_two_resources");
  if ((options.metric == ResourceProfileMetric::kActivityFrequency || options.metric == ResourceProfileMetric::kAverageDurationActivity) && !options.activity_given) throw std::invalid_argument("resource_profiles_activity: required for selected metric");
  return options;
}

LocalDiagnosticsOptions parse_local_diagnostics_params(const FieldLookup& field) {
  return parse_local_diagnostics_params(field, {});
}

LocalDiagnosticsOptions parse_local_diagnostics_params(const FieldLookup& field,
                                                       const FieldPresence& present) {
  LocalDiagnosticsOptions options;
  const auto supplied = [&](std::string_view n) { return present ? present(n) : !field(n).empty(); };
  const auto require = [&](std::string_view n) { const auto v = field(n); if (v.empty()) throw std::invalid_argument(std::string(n) + ": expected a value"); return v; };
  if (supplied("local_diagnostics_groups") &&
      supplied("local_diagnostics_groups_json"))
    throw std::invalid_argument(
        "local_diagnostics_groups/local_diagnostics_groups_json: choose one group carrier");
  if (supplied("local_diagnostics_group_attribute")) options.group_attribute = require("local_diagnostics_group_attribute");
  if (supplied("local_diagnostics_resource_attribute")) options.resource_attribute = require("local_diagnostics_resource_attribute");
  if (supplied("local_diagnostics_activity_attribute")) options.activity_attribute = require("local_diagnostics_activity_attribute");
  if (supplied("local_diagnostics_groups_json")) {
    constexpr std::string_view parameter = "local_diagnostics_groups_json";
    const auto value = HeuristicDecorationValueParser(
        require(parameter), parameter, false, true).parse();
    const auto* groups = std::get_if<HeuristicStructuredValue::Object>(&value.value);
    if (!groups)
      throw std::invalid_argument(std::string(parameter) +
                                  ": expected a JSON object of resource arrays");
    for (const auto& [group, resources_value] : *groups) {
      const auto* resources =
          std::get_if<HeuristicStructuredValue::Array>(&resources_value.value);
      if (!resources)
        throw std::invalid_argument(std::string(parameter) +
                                    ": expected an array of resource strings");
      auto& destination = options.explicit_groups[group];
      destination.reserve(resources->size());
      for (const auto& resource_value : *resources) {
        const auto* resource = std::get_if<std::string>(&resource_value.value);
        if (!resource)
          throw std::invalid_argument(std::string(parameter) +
                                      ": expected a string resource name");
        destination.push_back(*resource);
      }
    }
  }
  if (supplied("local_diagnostics_groups")) {
    const auto encoded = require("local_diagnostics_groups");
    const auto trim = [](std::string value) {
      const auto first = value.find_first_not_of(" \t\r\n");
      if (first == std::string::npos) return std::string{};
      const auto last = value.find_last_not_of(" \t\r\n");
      return value.substr(first, last - first + 1);
    };
    const auto strict_resources = [&](std::string_view value) {
      std::vector<std::string> resources;
      std::size_t start = 0;
      for (std::size_t i = 0; i <= value.size(); ++i) {
        if (i != value.size() && value[i] != ',') continue;
        const auto token = trim(std::string(value.substr(start, i - start)));
        if (token.empty()) throw std::invalid_argument("local_diagnostics_groups: empty resource");
        resources.push_back(token);
        start = i + 1;
      }
      return resources;
    };
    std::size_t pos = 0;
    while (pos < encoded.size()) {
      const auto end = encoded.find(';', pos); const auto part = encoded.substr(pos, end == std::string::npos ? std::string::npos : end - pos);
      if (trim(std::string(part)).empty()) throw std::invalid_argument("local_diagnostics_groups: empty group");
      const auto colon = part.find(':');
      if (colon == std::string::npos || colon == 0 || part.find(':', colon + 1) != std::string::npos) throw std::invalid_argument("local_diagnostics_groups: expected group:resource,...");
      const auto group = trim(part.substr(0, colon));
      const auto resources = strict_resources(part.substr(colon + 1));
      if (group.empty() || resources.empty() || options.explicit_groups.contains(group)) throw std::invalid_argument("local_diagnostics_groups: invalid or duplicate group");
      options.explicit_groups[group] = resources;
      if (end == std::string::npos) break;
      pos = end + 1;
      if (pos == encoded.size()) throw std::invalid_argument("local_diagnostics_groups: trailing separator");
    }
  }
  if (supplied("local_diagnostics_max_groups")) options.max_groups = parse_positive_size(require("local_diagnostics_max_groups"), "local_diagnostics_max_groups");
  if (supplied("local_diagnostics_max_resources")) options.max_resources = parse_positive_size(require("local_diagnostics_max_resources"), "local_diagnostics_max_resources");
  if (supplied("local_diagnostics_max_rows")) options.max_rows = parse_positive_size(require("local_diagnostics_max_rows"), "local_diagnostics_max_rows");
  return options;
}

TraceAttributeClusteringOptions parse_clustering_params(const FieldLookup& field) { return parse_clustering_params(field, {}); }
TraceAttributeClusteringOptions parse_clustering_params(const FieldLookup& field, const FieldPresence& present) {
  TraceAttributeClusteringOptions o;
  const auto supplied=[&](std::string_view n){return present?present(n):!field(n).empty();};
  const auto req=[&](std::string_view n){auto v=field(n); if(v.empty()) throw std::invalid_argument(std::string(n)+": expected a value"); return v;};
  if(supplied("clustering_trace_attribute")) o.trace_attribute=req("clustering_trace_attribute");
  if(supplied("clustering_activity_attribute")) o.activity_attribute=req("clustering_activity_attribute");
  if(supplied("clustering_variant")) { const auto v=req("clustering_variant");
    if(v=="DMM_LEVEN"||v=="dmm_leven") o.variant=TraceAttributeClusteringVariant::kDmmLeven;
    else if(v=="AVG_LEVEN"||v=="avg_leven") o.variant=TraceAttributeClusteringVariant::kAvgLeven;
    else if(v=="DMM_VEC"||v=="dmm_vec") o.variant=TraceAttributeClusteringVariant::kDmmVec;
    else if(v=="AVG_VEC"||v=="avg_vec") o.variant=TraceAttributeClusteringVariant::kAvgVec;
    else if(v=="DFG"||v=="dfg") o.variant=TraceAttributeClusteringVariant::kDfg;
    else throw std::invalid_argument("clustering_variant: unknown variant"); }
  if(supplied("clustering_alpha")) {o.alpha=parse_finite_double(req("clustering_alpha"),"clustering_alpha"); if(o.alpha<0||o.alpha>1) throw std::invalid_argument("clustering_alpha must be in [0,1]");}
  if(supplied("clustering_percent")) {o.percent=parse_finite_double(req("clustering_percent"),"clustering_percent"); if(o.percent<=0||o.percent>1) throw std::invalid_argument("clustering_percent must be in (0,1]");}
  if(supplied("clustering_max_groups")) o.max_groups=parse_positive_size(req("clustering_max_groups"),"clustering_max_groups");
  if(supplied("clustering_max_output_nodes")) o.max_output_nodes=parse_positive_size(req("clustering_max_output_nodes"),"clustering_max_output_nodes");
  if(o.trace_attribute.empty()) throw std::invalid_argument("clustering_trace_attribute: required");
  return o;
}

ProfileClusteringOptions parse_profile_clustering_params(const FieldLookup& field) {
  return parse_profile_clustering_params(field, {});
}

ProfileClusteringOptions parse_profile_clustering_params(
    const FieldLookup& field, const FieldPresence& present) {
  ProfileClusteringOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("profile_variant")) {
    std::string variant(require("profile_variant"));
    std::transform(variant.begin(), variant.end(), variant.begin(),
                   [](unsigned char c) {
                     return static_cast<char>(std::tolower(c));
                   });
    if (variant != "sklearn_profiles")
      throw std::invalid_argument(
          "profile_variant: expected sklearn_profiles");
    options.variant = ProfileClusteringVariant::kSklearnProfiles;
  }
  if (supplied("profile_activity_attribute"))
    options.activity_attribute = require("profile_activity_attribute");
  if (supplied("profile_cluster_count"))
    options.cluster_count = parse_positive_size(
        require("profile_cluster_count"), "profile_cluster_count");
  if (supplied("profile_max_iterations"))
    options.max_iterations = parse_positive_size(
        require("profile_max_iterations"), "profile_max_iterations");
  if (supplied("profile_max_traces"))
    options.max_traces = parse_positive_size(require("profile_max_traces"),
                                             "profile_max_traces");
  if (supplied("profile_max_features"))
    options.max_features = parse_positive_size(
        require("profile_max_features"), "profile_max_features");
  if (supplied("profile_seed"))
    options.seed = parse_nonnegative_size(require("profile_seed"),
                                          "profile_seed");
  if (supplied("profile_tolerance")) {
    options.tolerance = parse_finite_double(require("profile_tolerance"),
                                            "profile_tolerance");
    if (options.tolerance < 0.0)
      throw std::invalid_argument("profile_tolerance must be non-negative");
  }
  if (supplied("profile_include_activity"))
    options.include_activity_representation = parse_boolean(
        require("profile_include_activity"), "profile_include_activity");
  if (supplied("profile_include_succession"))
    options.include_succession_representation = parse_boolean(
        require("profile_include_succession"), "profile_include_succession");
  if (supplied("profile_trace_string_attributes"))
    options.trace_string_attributes = parse_strict_csv(
        require("profile_trace_string_attributes"),
        "profile_trace_string_attributes");
  if (supplied("profile_event_string_attributes"))
    options.event_string_attributes = parse_strict_csv(
        require("profile_event_string_attributes"),
        "profile_event_string_attributes");
  if (supplied("profile_trace_numeric_attributes"))
    options.trace_numeric_attributes = parse_strict_csv(
        require("profile_trace_numeric_attributes"),
        "profile_trace_numeric_attributes");
  if (supplied("profile_event_numeric_attributes"))
    options.event_numeric_attributes = parse_strict_csv(
        require("profile_event_numeric_attributes"),
        "profile_event_numeric_attributes");
  if (supplied("profile_feature_names"))
    options.feature_names = parse_strict_csv(require("profile_feature_names"),
                                             "profile_feature_names");
  if (supplied("profile_scale_numeric"))
    options.scale_numeric = parse_boolean(require("profile_scale_numeric"),
                                          "profile_scale_numeric");
  if (supplied("profile_skip_identifiers"))
    options.skip_identifiers = parse_boolean(require("profile_skip_identifiers"),
                                             "profile_skip_identifiers");
  if (supplied("profile_common_features"))
    options.common_features = parse_positive_size(require("profile_common_features"), "profile_common_features");
  return options;
}

ProfileClusteringRequest parse_profile_clustering_request(
    const FieldLookup& field, const FieldPresence& present) {
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  ProfileClusteringRequest request;
  request.options = parse_profile_clustering_params(field, present);
  if (supplied("profile_engine")) {
    const auto engine = std::string(field("profile_engine"));
    if (engine == "native") request.native_engine = true;
    else if (engine != "reference")
      throw std::invalid_argument("profile_engine: expected reference or native");
  }
  if (!request.native_engine) {
    if (request.options.seed > 0xffffffffULL)
      throw std::invalid_argument(
          "profile_seed: the reference random_state must be below 2^32");
    request.kmeans.cluster_count = request.options.cluster_count;
    request.kmeans.seed = static_cast<std::uint32_t>(request.options.seed);
    if (supplied("profile_max_iterations"))
      request.kmeans.max_iterations = request.options.max_iterations;
    if (supplied("profile_tolerance")) request.kmeans.tolerance = request.options.tolerance;
  }
  return request;
}

ProfileClusteringResult run_profile_clustering(
    const EventLog& log, const ProfileClusteringRequest& request, ProfileFeatureCache* cache) {
  return request.native_engine
             ? discover_profile_clustering(log, request.options)
         : cache != nullptr
             ? reference_profile_clustering_result(log, request.options, request.kmeans, *cache)
             : reference_profile_clustering_result(log, request.options, request.kmeans);
}

ChaoticActivitiesOptions parse_chaotic_activities_params(
    const FieldLookup& field) {
  return parse_chaotic_activities_params(field, {});
}

ChaoticActivitiesOptions parse_chaotic_activities_params(
    const FieldLookup& field, const FieldPresence& present) {
  ChaoticActivitiesOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("chaotic_activity_key"))
    options.activity_key = require("chaotic_activity_key");
  if (supplied("chaotic_alpha")) {
    options.alpha = parse_finite_double(require("chaotic_alpha"),
                                        "chaotic_alpha");
    if (*options.alpha < 0.0)
      throw std::invalid_argument(
          "chaotic_alpha: expected a finite non-negative number");
  }
  if (supplied("chaotic_max_activities"))
    options.max_activities = parse_positive_size(
        require("chaotic_max_activities"), "chaotic_max_activities");
  if (supplied("chaotic_max_events"))
    options.max_events = parse_positive_size(require("chaotic_max_events"),
                                             "chaotic_max_events");
  return options;
}

PassedTimeOptions parse_passed_time_params(const FieldLookup& field) {
  return parse_passed_time_params(field, {});
}

PassedTimeOptions parse_passed_time_params(const FieldLookup& field,
                                           const FieldPresence& present) {
  PassedTimeOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (!supplied("passed_time_activity"))
    throw std::invalid_argument("passed_time_activity: required");
  options.activity = require("passed_time_activity");
  if (supplied("passed_time_variant")) {
    const auto value = require("passed_time_variant");
    if (value == "pre" || value == "PRE")
      options.variant = PassedTimeVariant::kPre;
    else if (value == "post" || value == "POST")
      options.variant = PassedTimeVariant::kPost;
    else if (value == "prepost" || value == "PREPOST" ||
             value == "pre_post")
      options.variant = PassedTimeVariant::kPrePost;
    else
      throw std::invalid_argument(
          "passed_time_variant: expected pre, post, or prepost");
  }
  if (supplied("passed_time_activity_key"))
    options.activity_key = require("passed_time_activity_key");
  if (supplied("passed_time_timestamp_key"))
    options.timestamp_key = require("passed_time_timestamp_key");
  if (supplied("passed_time_start_timestamp_key"))
    options.start_timestamp_key = require("passed_time_start_timestamp_key");
  if (supplied("passed_time_aggregation")) {
    const auto value = require("passed_time_aggregation");
    if (value == "mean")
      options.performance_aggregation = DfgPerformanceAggregation::kMean;
    else if (value == "median")
      options.performance_aggregation = DfgPerformanceAggregation::kMedian;
    else if (value == "min" || value == "minimum")
      options.performance_aggregation = DfgPerformanceAggregation::kMinimum;
    else if (value == "max" || value == "maximum")
      options.performance_aggregation = DfgPerformanceAggregation::kMaximum;
    else if (value == "stdev" || value == "standard_deviation")
      options.performance_aggregation =
          DfgPerformanceAggregation::kStandardDeviation;
    else if (value == "sum")
      options.performance_aggregation = DfgPerformanceAggregation::kSum;
    else
      throw std::invalid_argument(
          "passed_time_aggregation: expected mean, median, min, max, stdev, or sum");
  }
  if (supplied("passed_time_business_hours"))
    options.use_business_hours =
        parse_boolean(require("passed_time_business_hours"),
                      "passed_time_business_hours");
  if (supplied("passed_time_business_hour_slots"))
    options.business_hour_slots = parse_business_hour_slots(
        require("passed_time_business_hour_slots"),
        "passed_time_business_hour_slots");
  return options;
}

ServiceTimeOptions parse_service_time_params(const FieldLookup& field) {
  return parse_service_time_params(field, {});
}

ServiceTimeOptions parse_service_time_params(const FieldLookup& field,
                                             const FieldPresence& present) {
  ServiceTimeOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("service_time_activity_key"))
    options.activity_key = require("service_time_activity_key");
  if (supplied("service_time_start_timestamp_key"))
    options.start_timestamp_key = require("service_time_start_timestamp_key");
  if (supplied("service_time_timestamp_key"))
    options.timestamp_key = require("service_time_timestamp_key");
  if (supplied("service_time_aggregation")) {
    const auto value = require("service_time_aggregation");
    if (value == "mean")
      options.aggregation = DfgPerformanceAggregation::kMean;
    else if (value == "median")
      options.aggregation = DfgPerformanceAggregation::kMedian;
    else if (value == "min" || value == "minimum")
      options.aggregation = DfgPerformanceAggregation::kMinimum;
    else if (value == "max" || value == "maximum")
      options.aggregation = DfgPerformanceAggregation::kMaximum;
    else if (value == "sum")
      options.aggregation = DfgPerformanceAggregation::kSum;
    else
      throw std::invalid_argument(
          "service_time_aggregation: expected mean, median, min, max, or sum");
  }
  if (supplied("service_time_business_hours"))
    options.use_business_hours =
        parse_boolean(require("service_time_business_hours"),
                      "service_time_business_hours");
  if (supplied("service_time_business_hour_slots"))
    options.business_hour_slots = parse_business_hour_slots(
        require("service_time_business_hour_slots"),
        "service_time_business_hour_slots");
  return options;
}

ReworkOptions parse_rework_params(const FieldLookup& field) {
  return parse_rework_params(field, {});
}

ReworkOptions parse_rework_params(const FieldLookup& field,
                                  const FieldPresence& present) {
  ReworkOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("rework_variant")) {
    const auto value = require("rework_variant");
    if (value == "activities" || value == "ACTIVITIES")
      options.variant = ReworkVariant::kActivities;
    else if (value == "cases" || value == "CASES")
      options.variant = ReworkVariant::kCases;
    else
      throw std::invalid_argument(
          "rework_variant: expected activities or cases");
  }
  if (supplied("rework_activity_key"))
    options.activity_key = require("rework_activity_key");
  if (supplied("rework_case_id_key"))
    options.case_id_key = require("rework_case_id_key");
  return options;
}

CycleTimeOptions parse_cycle_time_params(const FieldLookup& field) {
  return parse_cycle_time_params(field, {});
}

CycleTimeOptions parse_cycle_time_params(const FieldLookup& field,
                                         const FieldPresence& present) {
  CycleTimeOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("cycle_time_timestamp_key"))
    options.timestamp_key = require("cycle_time_timestamp_key");
  if (supplied("cycle_time_start_timestamp_key"))
    options.start_timestamp_key = require("cycle_time_start_timestamp_key");
  return options;
}

CaseArrivalOptions parse_case_arrival_params(const FieldLookup& field) {
  return parse_case_arrival_params(field, {});
}

CaseArrivalOptions parse_case_arrival_params(const FieldLookup& field,
                                             const FieldPresence& present) {
  CaseArrivalOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("case_arrival_timestamp_key"))
    options.timestamp_key = require("case_arrival_timestamp_key");
  if (supplied("case_arrival_business_hours"))
    options.use_business_hours = parse_boolean(
        require("case_arrival_business_hours"), "case_arrival_business_hours");
  if (supplied("case_arrival_business_hour_slots"))
    options.business_hour_slots = parse_business_hour_slots(
        require("case_arrival_business_hour_slots"),
        "case_arrival_business_hour_slots");
  if (!options.use_business_hours && !options.business_hour_slots.empty())
    options.business_hour_slots.clear();
  return options;
}

CaseStatisticsOptions parse_case_statistics_params(const FieldLookup& field) {
  return parse_case_statistics_params(field, {});
}

CaseStatisticsOptions parse_case_statistics_params(
    const FieldLookup& field, const FieldPresence& present) {
  CaseStatisticsOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("case_statistics_case_id_key"))
    options.case_id_key = require("case_statistics_case_id_key");
  if (supplied("case_statistics_timestamp_key"))
    options.timestamp_key = require("case_statistics_timestamp_key");
  if (supplied("case_statistics_enable_sort"))
    options.enable_sort = parse_boolean(require("case_statistics_enable_sort"),
                                        "case_statistics_enable_sort");
  if (supplied("case_statistics_sort_by")) {
    options.sort_by_given = true;
    const auto value = require("case_statistics_sort_by");
    if (value == "case_id" || value == "CASE_ID")
      options.sort_by = CaseStatisticsSortBy::kCaseId;
    else if (value == "start_time" || value == "START_TIME")
      options.sort_by = CaseStatisticsSortBy::kStartTime;
    else if (value == "end_time" || value == "END_TIME")
      options.sort_by = CaseStatisticsSortBy::kEndTime;
    else if (value == "duration" || value == "DURATION")
      options.sort_by = CaseStatisticsSortBy::kDuration;
    else
      throw std::invalid_argument(
          "case_statistics_sort_by: expected case_id, start_time, end_time, or duration");
  }
  if (supplied("case_statistics_sort_ascending"))
    options.sort_ascending = parse_boolean(
        require("case_statistics_sort_ascending"),
        "case_statistics_sort_ascending");
  if (supplied("case_statistics_max_cases"))
    options.max_cases = parse_nonnegative_size(
        require("case_statistics_max_cases"), "case_statistics_max_cases");
  if (supplied("case_statistics_business_hours"))
    options.use_business_hours = parse_boolean(
        require("case_statistics_business_hours"),
        "case_statistics_business_hours");
  if (supplied("case_statistics_business_hour_slots"))
    options.business_hour_slots = parse_business_hour_slots(
        require("case_statistics_business_hour_slots"),
        "case_statistics_business_hour_slots");
  if (!options.use_business_hours && !options.business_hour_slots.empty())
    options.business_hour_slots.clear();
  return options;
}

AttributeStatisticsOptions parse_attribute_statistics_params(
    const FieldLookup& field) {
  return parse_attribute_statistics_params(field, {});
}

AttributeStatisticsOptions parse_attribute_statistics_params(
    const FieldLookup& field, const FieldPresence& present) {
  AttributeStatisticsOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (!supplied("attribute_statistics_key"))
    throw std::invalid_argument("attribute_statistics_key: required");
  options.attribute_key = require("attribute_statistics_key");
  if (supplied("attribute_statistics_scope")) {
    const auto value = require("attribute_statistics_scope");
    if (value == "events" || value == "event" || value == "EVENTS")
      options.scope = AttributeStatisticsScope::kEvents;
    else if (value == "traces" || value == "trace" || value == "TRACES")
      options.scope = AttributeStatisticsScope::kTraces;
    else
      throw std::invalid_argument(
          "attribute_statistics_scope: expected events or traces");
  }
  if (supplied("attribute_statistics_keep_once_per_case"))
    options.keep_once_per_case = parse_boolean(
        require("attribute_statistics_keep_once_per_case"),
        "attribute_statistics_keep_once_per_case");
  if (options.scope == AttributeStatisticsScope::kTraces)
    options.keep_once_per_case = false;
  return options;
}

AttributeDistributionOptions parse_attribute_distribution_params(
    const FieldLookup& field) {
  return parse_attribute_distribution_params(field, {});
}

AttributeDistributionOptions parse_attribute_distribution_params(
    const FieldLookup& field, const FieldPresence& present) {
  AttributeDistributionOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  // A present empty key is the field named "", not the omitted default.
  if (supplied("attribute_distribution_timestamp_key"))
    options.timestamp_key = field("attribute_distribution_timestamp_key");
  if (supplied("attribute_distribution_type")) {
    const auto value = require("attribute_distribution_type");
    if (value == "days_month" || value == "DAYS_MONTH")
      options.distribution = EventDistributionType::kDaysMonth;
    else if (value == "months" || value == "MONTHS")
      options.distribution = EventDistributionType::kMonths;
    else if (value == "years" || value == "YEARS")
      options.distribution = EventDistributionType::kYears;
    else if (value == "hours" || value == "HOURS")
      options.distribution = EventDistributionType::kHours;
    else if (value == "days_week" || value == "DAYS_WEEK")
      options.distribution = EventDistributionType::kDaysWeek;
    else if (value == "weeks" || value == "WEEKS")
      options.distribution = EventDistributionType::kWeeks;
    else
      throw std::invalid_argument(
          "attribute_distribution_type: expected days_month, months, years, hours, days_week, or weeks");
  }
  return options;
}

AttributeKdeOptions parse_attribute_kde_params(const FieldLookup& field) {
  return parse_attribute_kde_params(field, {});
}

AttributeKdeOptions parse_attribute_kde_params(const FieldLookup& field,
                                               const FieldPresence& present) {
  AttributeKdeOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (!supplied("attribute_kde_key"))
    throw std::invalid_argument("attribute_kde_key: required");
  options.attribute_key = require("attribute_kde_key");
  if (supplied("attribute_kde_variant")) {
    const auto value = require("attribute_kde_variant");
    if (value == "numeric" || value == "NUMERIC")
      options.variant = AttributeKdeVariant::kNumeric;
    else if (value == "date" || value == "DATE")
      options.variant = AttributeKdeVariant::kDate;
    else
      throw std::invalid_argument(
          "attribute_kde_variant: expected numeric or date");
  }
  if (supplied("attribute_kde_graph_points"))
    options.graph_points = parse_positive_size(
        require("attribute_kde_graph_points"), "attribute_kde_graph_points");
  if (supplied("attribute_kde_points_to_sample"))
    options.points_to_sample = parse_positive_size(
        require("attribute_kde_points_to_sample"),
        "attribute_kde_points_to_sample");
  return options;
}

BoundaryActivitiesOptions parse_boundary_activities_params(
    const FieldLookup& field) {
  return parse_boundary_activities_params(field, {});
}

BoundaryActivitiesOptions parse_boundary_activities_params(
    const FieldLookup& field, const FieldPresence& present) {
  BoundaryActivitiesOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("boundary_activities_variant")) {
    const auto value = require("boundary_activities_variant");
    if (value == "start" || value == "START")
      options.variant = BoundaryActivitiesVariant::kStart;
    else if (value == "end" || value == "END")
      options.variant = BoundaryActivitiesVariant::kEnd;
    else if (value == "both" || value == "BOTH")
      options.variant = BoundaryActivitiesVariant::kBoth;
    else
      throw std::invalid_argument(
          "boundary_activities_variant: expected start, end, or both");
  }
  if (supplied("boundary_activities_activity_key"))
    options.activity_key = require("boundary_activities_activity_key");
  return options;
}

VariantStatisticsOptions parse_variant_statistics_params(
    const FieldLookup& field) {
  return parse_variant_statistics_params(field, {});
}

VariantStatisticsOptions parse_variant_statistics_params(
    const FieldLookup& field, const FieldPresence& present) {
  VariantStatisticsOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  if (supplied("variant_statistics_activity_key"))
    options.activity_key = require("variant_statistics_activity_key");
  if (supplied("variant_statistics_max_variants"))
    options.max_variants = parse_nonnegative_size(
        require("variant_statistics_max_variants"),
        "variant_statistics_max_variants");
  return options;
}

KnowledgeInjectionOptions parse_knowledge_injection_params(
    const FieldLookup& field) {
  return parse_knowledge_injection_params(field, {});
}

KnowledgeInjectionOptions parse_knowledge_injection_params(
    const FieldLookup& field, const FieldPresence& present) {
  KnowledgeInjectionOptions options;
  if (const auto value = field("knowledge_variant"); !value.empty())
    options.variant = knowledge_injection_variant_from_string(value);
  options.description = field("knowledge_description");
  options.query = field("knowledge_query");
  options.database_schema = field("knowledge_database_schema");
  if (present && present("knowledge_max_input_bytes"))
    options.max_input_bytes = parse_positive_size(
        field("knowledge_max_input_bytes"), "knowledge_max_input_bytes");
  if (present && present("knowledge_max_prompt_bytes"))
    options.max_prompt_bytes = parse_positive_size(
        field("knowledge_max_prompt_bytes"), "knowledge_max_prompt_bytes");
  return options;
}

LogConversionOptions parse_log_conversion_params(const FieldLookup& field) {
  return parse_log_conversion_params(field, FieldPresence{});
}

LogConversionOptions parse_log_conversion_params(const FieldLookup& field,
                                                 const FieldPresence& present) {
  LogConversionOptions options;
  const auto supplied = [&](std::string_view name) {
    return present ? present(name) : !field(name).empty();
  };
  const auto require = [&](std::string_view name) {
    const auto value = field(name);
    if (value.empty())
      throw std::invalid_argument(std::string(name) + ": expected a value");
    return value;
  };
  const auto require_name = [&](std::string_view name) {
    const auto value = selector_name(require(name));
    if (value.empty())
      throw std::invalid_argument(std::string(name) +
                                  ": expected a non-empty name");
    return value;
  };

  if (supplied("log_conversion_variant")) {
    options.variant = parse_log_conversion_variant(
        require("log_conversion_variant"));
  }
  if (supplied("log_conversion_include_case_attributes")) {
    options.include_case_attributes = parse_boolean(
        require("log_conversion_include_case_attributes"),
        "log_conversion_include_case_attributes");
  }
  if (supplied("log_conversion_case_attribute_prefix")) {
    // An explicitly empty prefix is meaningful: it makes every flattened
    // field a case field, matching the core conversion contract.
    options.case_attribute_prefix = field("log_conversion_case_attribute_prefix");
  }
  if (supplied("log_conversion_case_id_key")) {
    options.case_id_key = require_name("log_conversion_case_id_key");
  }
  if (supplied("log_conversion_stream_postprocessing")) {
    options.remove_null_fields = parse_boolean(
        require("log_conversion_stream_postprocessing"),
        "log_conversion_stream_postprocessing");
  }
  if (supplied("log_conversion_max_rows_to_materialize")) {
    options.max_rows_to_materialize = parse_nonnegative_size(
        require("log_conversion_max_rows_to_materialize"),
        "log_conversion_max_rows_to_materialize");
  }
  if (supplied("log_conversion_deep_copy")) {
    options.deep_copy = parse_boolean(require("log_conversion_deep_copy"),
                                      "log_conversion_deep_copy");
  }
  if (supplied("log_conversion_compress")) {
    options.compress = parse_boolean(require("log_conversion_compress"),
                                     "log_conversion_compress");
  }
  if (supplied("log_conversion_lazy_output")) {
    options.lazy_output = parse_boolean(
        require("log_conversion_lazy_output"),
        "log_conversion_lazy_output");
  }
  if (supplied("log_conversion_graph_case_id_attribute")) {
    options.graph_case_id_attribute =
        require_name("log_conversion_graph_case_id_attribute");
  }
  if (supplied("log_conversion_include_df")) {
    options.include_directly_follows = parse_boolean(
        require("log_conversion_include_df"), "log_conversion_include_df");
  }
  if (supplied("log_conversion_return_variants")) {
    options.return_variants = parse_boolean(
        require("log_conversion_return_variants"),
        "log_conversion_return_variants");
  }
  if (supplied("log_conversion_max_variants_to_return")) {
    options.max_variants_to_return = parse_nonnegative_size(
        require("log_conversion_max_variants_to_return"),
        "log_conversion_max_variants_to_return");
  }
  if (supplied("log_conversion_max_graph_nodes")) {
    options.max_graph_nodes = parse_positive_size(
        require("log_conversion_max_graph_nodes"),
        "log_conversion_max_graph_nodes");
  }
  if (supplied("log_conversion_max_graph_edges")) {
    options.max_graph_edges = parse_positive_size(
        require("log_conversion_max_graph_edges"),
        "log_conversion_max_graph_edges");
  }

  // Attribute-node selectors use the same escaped comma grammar as the
  // existing target adapters. Unlike the permissive legacy helper, this
  // conversion parser rejects empty list members so malformed requests are
  // never silently changed.
  const auto parse_attribute_list = [&](std::string_view name) {
    const auto value = require(name);
    std::vector<std::string> result;
    std::string current;
    bool escaped = false;
    const auto flush = [&]() {
      const auto token = trim_text(current);
      if (token.empty())
        throw std::invalid_argument(std::string(name) +
                                    ": values must not be empty");
      result.push_back(token);
      current.clear();
    };
    for (const char character : value) {
      if (escaped) {
        if (character != ',' && character != '\\')
          throw std::invalid_argument(
              std::string(name) +
              ": invalid escape (use \\, or \\\\)");
        current.push_back(character);
        escaped = false;
      } else if (character == '\\') {
        escaped = true;
      } else if (character == ',') {
        flush();
      } else {
        current.push_back(character);
      }
    }
    if (escaped)
      throw std::invalid_argument(std::string(name) + ": dangling escape");
    flush();
    return result;
  };
  if (supplied("log_conversion_case_attributes_as_nodes")) {
    options.case_attributes_as_nodes =
        parse_attribute_list("log_conversion_case_attributes_as_nodes");
  }
  if (supplied("log_conversion_event_attributes_as_nodes")) {
    options.event_attributes_as_nodes =
        parse_attribute_list("log_conversion_event_attributes_as_nodes");
  }
  return options;
}

void set_xes_decompressed_ceiling(std::size_t bytes) noexcept {
  g_xes_decompressed_ceiling.store(bytes);
}

std::size_t xes_decompressed_ceiling() noexcept {
  return g_xes_decompressed_ceiling.load();
}

}  // namespace minera
