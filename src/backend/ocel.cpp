#include "minera/ocel.hpp"
#include "minera/ocdfg_edge_performance.hpp"
#include "minera/conformance.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/timestamp.hpp"
#include "minera/filtering_common.hpp"
#include "ocel_frame_types.hpp"
#include "mine_shared_logs_internal.hpp"
#include "ocdfg_index.hpp"
#include "ocel_ids.hpp"
#include "ocel_reader_index.hpp"
#include "ocel_rows.hpp"
#include "ocel_settled.hpp"
#include "ocel_xml_times.hpp"
#include "ocpn_projection.hpp"
#include "parallel_parts.hpp"
#include "python_isoformat.hpp"
#include "pandas_to_datetime.hpp"
#include "frame_times.hpp"
#include "python_scalar.hpp"
#include "reference_tree_net.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <deque>
#include <string_view>
#include <bit>
#include <charconv>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <numeric>
#include <iomanip>
#include <iterator>
#include <limits>
#include <locale>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <span>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>

namespace minera {
namespace {

// Default elapsed edge timing. Exact parsing keeps microseconds that a
// double epoch value loses at present-day magnitudes, and the conversion is
// shared with the typed timing path. Shapes the exact parser rejects keep the
// historic double projection.
std::optional<double> legacy_edge_elapsed(const std::string& from_text,
                                          const std::string& to_text) {
  // Round EG: a pair with a NaT end (an OCEL 2.0 SQLite '' or NULL time)
  // measures 0, as the reference's OC-DFG does (observed black-box).
  if (ocel_frame::nat_time_text(from_text) || ocel_frame::nat_time_text(to_text)) return 0.0;
  const auto from = parse_timestamp_exact(from_text);
  const auto to = parse_timestamp_exact(to_text);
  if (from && to) return ocdfg_elapsed_seconds(*from, *to);
  const auto from_seconds = parse_timestamp(from_text);
  const auto to_seconds = parse_timestamp(to_text);
  if (from_seconds && to_seconds) return *to_seconds - *from_seconds;
  return std::nullopt;
}

// An integer past 64 bits as Python's json.load reads it (an int of any
// size): its digits as written (Parser::python_numbers).
struct JsonBigInt {
  std::string text;
};

struct Json;

// A JSON object: its entries in document order, as the reference's dict
// keeps them, found by key and iterated in key order. A log's file holds a
// few objects per relation, mostly of two to six keys, so the entries stand
// in one block and a short object is searched in place (round MT: the maps
// these were took most of the reading of a log of 100,000 events).
class JsonObject {
 public:
  using value_type = std::pair<std::string, Json>;
  // Key order. An entry found by key compares with end() like a map's.
  class const_iterator {
   public:
    const_iterator() = default;
    const value_type& operator*() const { return *entry_; }
    const value_type* operator->() const { return entry_; }
    const_iterator& operator++();
    bool operator==(const const_iterator& other) const { return entry_ == other.entry_; }
    bool operator!=(const const_iterator& other) const { return entry_ != other.entry_; }

   private:
    friend class JsonObject;
    const JsonObject* object_ = nullptr;
    const value_type* entry_ = nullptr;
    std::size_t rank_ = 0;
  };

  // Defined after Json: the entries hold what is not complete here yet.
  JsonObject();
  JsonObject(JsonObject&&) noexcept;
  JsonObject& operator=(JsonObject&&) noexcept;
  ~JsonObject();

  [[nodiscard]] bool empty() const;
  [[nodiscard]] std::size_t size() const;
  [[nodiscard]] const_iterator begin() const { return at_rank(0); }
  [[nodiscard]] const_iterator end() const { return {}; }
  [[nodiscard]] const_iterator find(std::string_view key) const;
  [[nodiscard]] std::size_t count(std::string_view key) const { return find(key) == end() ? 0 : 1; }
  [[nodiscard]] const Json& at(std::string_view key) const;
  // The entries in document order.
  [[nodiscard]] const std::vector<value_type>& entries() const { return entries_; }
  void append(std::string key, Json value);
  // A repeated key keeps its first place and its last value.
  void merge_repeated_keys();

 private:
  static constexpr std::size_t kSearchedInPlace = 8;
  const std::vector<std::uint32_t>& key_order() const;
  const_iterator at_rank(std::size_t rank) const;

  std::vector<value_type> entries_;
  // The entries' positions by key, made when first needed.
  mutable std::unique_ptr<std::vector<std::uint32_t>> key_order_;
};

struct Json {
  using Object = JsonObject;
  using Array = std::vector<Json>;
  std::variant<std::nullptr_t, bool, std::int64_t, std::uint64_t, double, std::string, Array,
               Object, JsonBigInt>
      value;
  bool is_null() const { return std::holds_alternative<std::nullptr_t>(value); }
  bool is_bool() const { return std::holds_alternative<bool>(value); }
  bool is_int() const { return std::holds_alternative<std::int64_t>(value); }
  bool is_uint() const { return std::holds_alternative<std::uint64_t>(value); }
  bool is_big_int() const { return std::holds_alternative<JsonBigInt>(value); }
  bool is_number() const { return is_int() || std::holds_alternative<double>(value); }
  bool is_string() const { return std::holds_alternative<std::string>(value); }
  bool is_scalar() const {
    return is_null() || is_bool() || is_number() || is_string();
  }
  bool is_array() const { return std::holds_alternative<Array>(value); }
  bool is_object() const { return std::holds_alternative<Object>(value); }
  const Object& object() const { return std::get<Object>(value); }
  const Array& array() const { return std::get<Array>(value); }
  const std::string& string() const { return std::get<std::string>(value); }
  // An object's entries in document order; none for any other value.
  const std::vector<JsonObject::value_type>& entries() const {
    static const std::vector<JsonObject::value_type> none;
    return is_object() ? object().entries() : none;
  }
};

JsonObject::JsonObject() = default;
JsonObject::JsonObject(JsonObject&&) noexcept = default;
JsonObject& JsonObject::operator=(JsonObject&&) noexcept = default;
JsonObject::~JsonObject() = default;
bool JsonObject::empty() const { return entries_.empty(); }
std::size_t JsonObject::size() const { return entries_.size(); }

const std::vector<std::uint32_t>& JsonObject::key_order() const {
  if (!key_order_) {
    key_order_ = std::make_unique<std::vector<std::uint32_t>>(entries_.size());
    std::iota(key_order_->begin(), key_order_->end(), std::uint32_t{0});
    std::stable_sort(key_order_->begin(), key_order_->end(), [this](std::uint32_t left, std::uint32_t right) {
      return entries_[left].first < entries_[right].first;
    });
  }
  return *key_order_;
}

JsonObject::const_iterator JsonObject::at_rank(std::size_t rank) const {
  const_iterator result;
  if (rank >= entries_.size()) return result;
  result.object_ = this;
  result.rank_ = rank;
  result.entry_ = &entries_[key_order()[rank]];
  return result;
}

JsonObject::const_iterator& JsonObject::const_iterator::operator++() {
  return *this = object_->at_rank(rank_ + 1);
}

JsonObject::const_iterator JsonObject::find(std::string_view key) const {
  if (entries_.size() <= kSearchedInPlace) {
    for (std::size_t i = 0; i < entries_.size(); ++i) {
      if (entries_[i].first != key) continue;
      const_iterator result;
      result.object_ = this;
      result.entry_ = &entries_[i];
      return result;
    }
    return end();
  }
  const auto& order = key_order();
  const auto found = std::lower_bound(order.begin(), order.end(), key, [this](std::uint32_t entry, std::string_view text) {
    return entries_[entry].first < text;
  });
  if (found == order.end() || entries_[*found].first != key) return end();
  return at_rank(static_cast<std::size_t>(found - order.begin()));
}

const Json& JsonObject::at(std::string_view key) const {
  const auto found = find(key);
  if (found == end()) throw std::out_of_range("JSON object has no such key");
  return found->second;
}

void JsonObject::append(std::string key, Json value) {
  entries_.emplace_back(std::move(key), std::move(value));
  key_order_.reset();
}

void JsonObject::merge_repeated_keys() {
  if (entries_.size() < 2) return;
  if (entries_.size() <= kSearchedInPlace) {
    for (std::size_t later = 1; later < entries_.size();) {
      std::size_t first = 0;
      while (entries_[first].first != entries_[later].first) ++first;
      if (first == later) { ++later; continue; }
      entries_[first].second = std::move(entries_[later].second);
      entries_.erase(entries_.begin() + static_cast<std::ptrdiff_t>(later));
    }
    return;
  }
  const auto& order = key_order();
  std::vector<bool> dropped;
  for (std::size_t i = 0; i < order.size();) {
    std::size_t last = i + 1;
    while (last < order.size() && entries_[order[last]].first == entries_[order[i]].first) ++last;
    if (last - i > 1) {
      dropped.resize(entries_.size());
      entries_[order[i]].second = std::move(entries_[order[last - 1]].second);
      for (std::size_t repeated = i + 1; repeated < last; ++repeated) dropped[order[repeated]] = true;
    }
    i = last;
  }
  if (dropped.empty()) return;
  std::vector<value_type> kept;
  kept.reserve(entries_.size());
  for (std::size_t i = 0; i < entries_.size(); ++i)
    if (!dropped[i]) kept.push_back(std::move(entries_[i]));
  entries_ = std::move(kept);
  key_order_.reset();
}

class Parser {
 public:
  Parser(const Parser&) = default;
  Parser(std::string_view input, const OcelJsonLimits& limits,
         bool unsigned_graph_counts = false)
      : input_(input), limits_(limits), unsigned_graph_counts_(unsigned_graph_counts) {
    if (input_.size() > limits_.max_bytes)
      throw std::invalid_argument("OCEL JSON file exceeds the " +
                                  ocel_limit_text(limits_.max_bytes) +
                                  " OCEL limit");
  }
  // A repeated object key keeps its first place and its last value, as
  // Python's json.load (the reference OCEL JSON readers) builds a dict.
  Parser& last_repeated_key_wins() {
    last_repeated_key_wins_ = true;
    return *this;
  }
  // Numbers as Python's json.load reads them (both reference OCEL JSON
  // readers, round EE): NaN, Infinity and -Infinity, a real past the double
  // range as an infinity, an integer past 64 bits as a JsonBigInt.
  Parser& python_numbers() {
    python_numbers_ = true;
    return *this;
  }
  Json parse() {
    return parse(none_taken);
  }
  // `taken(key, root so far, parser)` may take the array or object that begins at the parser's place, with
  // elements_in_parts: it stands empty in the document then.
  // `keys` gets the document's keys in its order, repeated ones too.
  template <typename Taken>
  Json parse(const Taken& taken, std::vector<std::string>* keys = nullptr) {
    keys_ = keys;
    skip();
    Json result = value(0, taken);
    skip();
    if (pos_ != input_.size()) fail("trailing JSON data");
    return result;
  }

 private:
  [[noreturn]] void fail(const char* message) const {
    throw std::invalid_argument(std::string("invalid OCEL JSON at ") +
                                std::to_string(pos_) + ": " + message);
  }
  void skip() {
    while (pos_ < input_.size() && (input_[pos_] == ' ' || input_[pos_] == '\n' ||
                                    input_[pos_] == '\r' || input_[pos_] == '\t'))
      ++pos_;
  }
  void expect(char c) {
    skip();
    if (pos_ >= input_.size() || input_[pos_] != c) fail("unexpected character");
    ++pos_;
  }
  static void append_utf8(std::string& out, unsigned code) {
    if (code <= 0x7f) out.push_back(static_cast<char>(code));
    else if (code <= 0x7ff) { out.push_back(static_cast<char>(0xc0 | (code >> 6))); out.push_back(static_cast<char>(0x80 | (code & 0x3f))); }
    else if (code <= 0xffff) { out.push_back(static_cast<char>(0xe0 | (code >> 12))); out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3f))); out.push_back(static_cast<char>(0x80 | (code & 0x3f))); }
    else { out.push_back(static_cast<char>(0xf0 | (code >> 18))); out.push_back(static_cast<char>(0x80 | ((code >> 12) & 0x3f))); out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3f))); out.push_back(static_cast<char>(0x80 | (code & 0x3f))); }
  }
  unsigned unicode_escape() {
    if (pos_ + 4 > input_.size()) fail("short unicode escape");
    unsigned code = 0;
    for (int i = 0; i < 4; ++i) {
      const char h = input_[pos_++];
      code <<= 4;
      if (h >= '0' && h <= '9') code += h - '0';
      else if (h >= 'a' && h <= 'f') code += h - 'a' + 10;
      else if (h >= 'A' && h <= 'F') code += h - 'A' + 10;
      else fail("bad unicode escape");
    }
    return code;
  }
  std::string string_value() {
    expect('"');
    std::string out;
    while (pos_ < input_.size()) {
      const std::size_t run = pos_;
      while (pos_ < input_.size() && input_[pos_] != '"' && input_[pos_] != '\\' &&
             static_cast<unsigned char>(input_[pos_]) >= 0x20)
        ++pos_;
      if (pos_ != run) {
        out.append(input_.data() + run, pos_ - run);
        if (pos_ == input_.size()) break;
      }
      unsigned char c = static_cast<unsigned char>(input_[pos_++]);
      if (c == '"') {
        if (out.size() > limits_.max_string_bytes) fail("string exceeds size limit");
        return out;
      }
      if (c < 0x20) fail("control character in string");
      if (pos_ >= input_.size()) fail("unterminated escape");
      const char esc = input_[pos_++];
      switch (esc) {
        case '"': out.push_back('"'); break; case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break; case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break; case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break; case 't': out.push_back('\t'); break;
        case 'u': {
          unsigned code = unicode_escape();
          if (code >= 0xd800 && code <= 0xdbff) {
            if (input_.substr(pos_, 2) != "\\u")
              fail("missing low surrogate");
            pos_ += 2;
            const unsigned low = unicode_escape();
            if (low < 0xdc00 || low > 0xdfff) fail("bad low surrogate");
            code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          } else if (code >= 0xdc00 && code <= 0xdfff) {
            fail("unexpected low surrogate");
          }
          append_utf8(out, code); break;
        }
        default: fail("unknown escape");
      }
      if (out.size() > limits_.max_string_bytes) fail("string exceeds size limit");
    }
    fail("unterminated string");
  }
  // Round OH: the elements of a big array right in the document (a log's events, its objects) are read in parts on
  // several threads. A part starts where a "{" and the key each element begins with stand (`{"id"`), which may be in
  // the middle of an element or in another array: it counts only where the part before it ends right there. Leaves
  // `pos_` after the array and answers true, or leaves everything as it was: the array is then read from its start,
  // and a fault in it named as always.
  // Round OI: what becomes of a part's elements is the caller's: `made()` makes a part's `Elements`, whose `take`
  // gets one element after the other; `used(elements)` gets the parts that count, in order.
  // Round OK: `Keyed` takes an object's entries instead (`"e1": {"ocel:activity"`), `take` gets each key and value.
 public:
  template <bool Keyed = false, typename Made, typename Used>
  bool elements_in_parts(const Made& made, const Used& used) {
    constexpr std::size_t kPart = std::size_t{4} << 20;
    constexpr char kEnd = Keyed ? '}' : ']';
    constexpr std::string_view kSpace = " \n\r\t";
    if (input_.size() - pos_ < 2 * kPart) return false;
    auto opening = pos_;
    if constexpr (Keyed) {
      // Past the entry's key, up to the colon.
      if (input_[pos_] != '"') return false;
      const auto key_end = input_.find('"', pos_ + 1);
      if (key_end == std::string_view::npos) return false;
      opening = input_.find_first_not_of(kSpace, key_end + 1);
      if (opening == std::string_view::npos || input_[opening] != ':') return false;
    }
    const auto brace = Keyed ? input_.find_first_not_of(kSpace, opening + 1) : opening;
    if (brace == std::string_view::npos || input_[brace] != '{') return false;
    const auto quote = input_.find_first_not_of(kSpace, brace + 1);
    if (quote == std::string_view::npos || input_[quote] != '"') return false;
    const auto closing = input_.find('"', quote + 1);
    if (closing == std::string_view::npos || closing - opening > 256) return false;
    const auto mark = input_.substr(opening, closing + 1 - opening);
    // Where the next element from `from` on begins: at the mark, or at the key that stands before it.
    const auto element_from = [&](std::size_t from) {
      const auto found = input_.find(mark, from);
      if (!Keyed || found == std::string_view::npos) return found;
      const auto key_end = input_.find_last_not_of(kSpace, found - 1);
      if (key_end == std::string_view::npos || key_end == 0 || input_[key_end] != '"') return std::string_view::npos;
      for (auto at = key_end; at-- > 0;) {
        if (input_[at] != '"') continue;
        auto before = at;
        while (before > 0 && input_[before - 1] == '\\') --before;
        if ((at - before) % 2 == 0) return at;
      }
      return std::string_view::npos;
    };
    struct Part {
      decltype(made()) elements;
      std::size_t start = 0, end = 0, nodes = 0;
      bool closed = false, read = false;
    };
    std::vector<Part> parts;
    parts.push_back({made(), pos_});
    for (auto at = pos_ + kPart; at < input_.size(); at += kPart) {
      const auto start = element_from(std::max(at, parts.back().start + 1));
      if (start == std::string_view::npos) break;
      if (start <= parts.back().start) continue;
      parts.push_back({made(), start});
      at = std::max(at, start);
    }
    if (parts.size() < 2) return false;
    std::atomic<std::size_t> next{0}, last{parts.size()};  // no part after `last` is needed
    detail::in_parallel_parts(4, 1, [&](std::size_t, std::size_t) {
      for (auto i = next++; i < parts.size() && i <= last; i = next++) {
        auto& part = parts[i];
        const auto stop = [&] {
          auto known = last.load();
          while (i < known && !last.compare_exchange_weak(known, i)) {}
        };
        try {
          Parser parser(*this);
          parser.pos_ = part.start;
          parser.nodes_ = 0;
          const auto until = i + 1 < parts.size() ? parts[i + 1].start : input_.size();
          while (i <= last) {
            if constexpr (Keyed) {
              parser.skip();
              auto key = parser.string_value();
              parser.expect(':');
              part.elements.take(std::move(key), parser.value(2));
            } else if constexpr (requires { part.elements.take_text(parser); }) {
              const auto place = parser.pos_;
              const auto nodes = parser.nodes_;
              if (!part.elements.take_text(parser)) {
                parser.pos_ = place;
                parser.nodes_ = nodes;
                part.elements.take(parser.value(2));
              }
            } else {
              part.elements.take(parser.value(2));
            }
            parser.skip();
            if (parser.pos_ < input_.size() && input_[parser.pos_] == kEnd) {
              ++parser.pos_;
              part.closed = true;
              stop();
              break;
            }
            parser.expect(',');
            parser.skip();
            if (parser.pos_ >= until) break;
          }
          part.end = parser.pos_;
          part.nodes = parser.nodes_;
          part.read = part.closed || part.end == until;
        } catch (const std::exception&) {
        }
        if (!part.read) stop();
      }
    });
    std::size_t nodes = nodes_, count = 0;
    for (;; ++count) {
      if (count == parts.size() || !parts[count].read) return false;
      nodes += parts[count].nodes;
      if (parts[count].closed) break;
    }
    if (nodes > limits_.max_nodes) return false;
    nodes_ = nodes;
    pos_ = parts[count].end;
    for (std::size_t i = 0; i <= count; ++i) used(parts[i].elements);
    return true;
  }
  // Round PV: what a reader of an element's text without its tree (`take_text`) needs. Whatever is not as it expects
  // it, it leaves to the tree, which also names what is wrong; so these say no more than that something is not there.
  [[nodiscard]] bool deep_enough(std::size_t depth) const { return depth <= limits_.max_depth; }
  // Whether the next value opens with `c`; past it then, and counted.
  bool opens(char c) {
    skip();
    if (pos_ >= input_.size() || input_[pos_] != c) return false;
    ++pos_;
    ++nodes_;
    return true;
  }
  [[nodiscard]] bool passes(char c) {
    skip();
    if (pos_ >= input_.size() || input_[pos_] != c) return false;
    ++pos_;
    return true;
  }
  // The next key and its colon; empty where there is none, or one with an escape.
  std::string_view plain_key() {
    if (!passes('"')) return {};
    const auto from = pos_;
    while (pos_ < input_.size() && input_[pos_] != '"' && input_[pos_] != '\\' &&
           static_cast<unsigned char>(input_[pos_]) >= 0x20)
      ++pos_;
    if (pos_ >= input_.size() || input_[pos_] != '"') return {};
    const auto key = input_.substr(from, pos_ - from);
    ++pos_;
    return passes(':') ? key : std::string_view{};
  }
  bool text(std::string& into) {
    skip();
    if (pos_ >= input_.size() || input_[pos_] != '"') return false;
    ++nodes_;
    into = string_value();
    return true;
  }
  Json value_at(std::size_t depth) { return value(depth); }
 private:
  bool array_in_parts(Json::Array& array) {
    if (std::thread::hardware_concurrency() < 2) return false;
    struct Elements {
      Json::Array values;
      void take(Json&& value) { values.push_back(std::move(value)); }
    };
    return elements_in_parts([] { return Elements{}; }, [&](Elements& part) {
      array.insert(array.end(), std::make_move_iterator(part.values.begin()), std::make_move_iterator(part.values.end()));
      part.values = Json::Array();
    });
  }
  static bool none_taken(const std::string&, const Json::Object&, Parser&) { return false; }
  Json value(std::size_t depth) { return value(depth, none_taken); }
  template <typename Taken>
  Json value(std::size_t depth, const Taken& taken) {
    if (depth > limits_.max_depth) fail("nesting exceeds depth limit");
    if (++nodes_ > limits_.max_nodes) fail("JSON node limit exceeded");
    skip();
    if (pos_ >= input_.size()) fail("unexpected end");
    const char c = input_[pos_];
    if (c == '"') return Json{string_value()};
    if (c == '{') {
      ++pos_; Json::Object object; skip();
      if (pos_ < input_.size() && input_[pos_] == '}') { ++pos_; return Json{std::move(object)}; }
      // The keys seen so far, for an object of many keys that may repeat none.
      std::unordered_set<std::string> seen;
      while (true) {
        skip(); if (pos_ >= input_.size() || input_[pos_] != '"') fail("object key must be string");
        auto key = string_value();
        if (!last_repeated_key_wins_ && !seen.insert(key).second) fail("duplicate object key");
        expect(':');
        if (depth == 0) {
          if (keys_) keys_->push_back(key);
          skip();
          const auto place = pos_;
          const auto nodes = nodes_;
          if (const auto container = input_.substr(pos_, 1); container == "[" || container == "{") {
            ++pos_; ++nodes_; skip();
            if (pos_ < input_.size() && taken(key, object, *this)) {
              object.append(std::move(key), container == "[" ? Json{Json::Array{}} : Json{Json::Object{}});
              skip();
              if (pos_ < input_.size() && input_[pos_] == '}') { ++pos_; break; }
              expect(',');
              continue;
            }
            pos_ = place;
            nodes_ = nodes;
          }
        }
        auto item = value(depth + 1); object.append(std::move(key), std::move(item)); skip();
        if (pos_ < input_.size() && input_[pos_] == '}') { ++pos_; break; }
        expect(',');
      }
      if (last_repeated_key_wins_) object.merge_repeated_keys();
      return Json{std::move(object)};
    }
    if (c == '[') {
      ++pos_; Json::Array array; skip();
      if (pos_ < input_.size() && input_[pos_] == ']') { ++pos_; return Json{std::move(array)}; }
      if (depth == 1 && array_in_parts(array)) return Json{std::move(array)};
      while (true) { array.push_back(value(depth + 1)); skip(); if (pos_ < input_.size() && input_[pos_] == ']') { ++pos_; break; } expect(','); }
      return Json{std::move(array)};
    }
    if (input_.substr(pos_, 4) == "true") { pos_ += 4; return Json{true}; }
    if (input_.substr(pos_, 5) == "false") { pos_ += 5; return Json{false}; }
    if (input_.substr(pos_, 4) == "null") { pos_ += 4; return Json{nullptr}; }
    if (python_numbers_) {
      if (input_.substr(pos_, 3) == "NaN") { pos_ += 3; return Json{std::numeric_limits<double>::quiet_NaN()}; }
      if (input_.substr(pos_, 8) == "Infinity") { pos_ += 8; return Json{std::numeric_limits<double>::infinity()}; }
      if (input_.substr(pos_, 9) == "-Infinity") { pos_ += 9; return Json{-std::numeric_limits<double>::infinity()}; }
    }
    const std::size_t start = pos_;
    if (input_[pos_] == '-') ++pos_;
    if (pos_ >= input_.size() || input_[pos_] < '0' || input_[pos_] > '9') fail("expected value");
    if (input_[pos_] == '0') ++pos_; else while (pos_ < input_.size() && input_[pos_] >= '0' && input_[pos_] <= '9') ++pos_;
    bool real = false;
    if (pos_ < input_.size() && input_[pos_] == '.') { real = true; ++pos_; if (pos_ >= input_.size() || input_[pos_] < '0' || input_[pos_] > '9') fail("bad number"); while (pos_ < input_.size() && input_[pos_] >= '0' && input_[pos_] <= '9') ++pos_; }
    if (pos_ < input_.size() && (input_[pos_] == 'e' || input_[pos_] == 'E')) { real = true; ++pos_; if (pos_ < input_.size() && (input_[pos_] == '+' || input_[pos_] == '-')) ++pos_; if (pos_ >= input_.size() || input_[pos_] < '0' || input_[pos_] > '9') fail("bad exponent"); while (pos_ < input_.size() && input_[pos_] >= '0' && input_[pos_] <= '9') ++pos_; }
    const auto token = input_.substr(start, pos_ - start);
    if (real) { std::string text(token); char* end = nullptr; const double n = std::strtod(text.c_str(), &end); if (end != text.c_str() + text.size() || (!std::isfinite(n) && !python_numbers_)) fail("bad number"); return Json{n}; }
    std::int64_t n = 0;
    const auto result = std::from_chars(token.data(), token.data() + token.size(), n);
    if (result.ec == std::errc() && result.ptr == token.data() + token.size())
      return Json{n};
    if (unsigned_graph_counts_ && token.front() != '-') {
      std::uint64_t count = 0;
      const auto unsigned_result =
          std::from_chars(token.data(), token.data() + token.size(), count);
      if (unsigned_result.ec == std::errc() &&
          unsigned_result.ptr == token.data() + token.size())
        return Json{count};
    }
    if (python_numbers_) return Json{JsonBigInt{std::string(token)}};
    fail("integer out of range");
  }
  std::string_view input_; const OcelJsonLimits& limits_; std::size_t pos_ = 0; std::size_t nodes_ = 0;
  bool unsigned_graph_counts_ = false;
  bool last_repeated_key_wins_ = false;
  bool python_numbers_ = false;
  std::vector<std::string>* keys_ = nullptr;
};

const Json& required(const Json::Object& o, std::string_view key) {
  auto it = o.find(key); if (it == o.end()) throw std::invalid_argument("missing OCEL field: " + std::string(key)); return it->second;
}
const Json* optional(const Json::Object& o, std::string_view key) { auto it = o.find(key); return it == o.end() ? nullptr : &it->second; }
std::string str(const Json& j, std::string_view field) { if (!j.is_string()) throw std::invalid_argument("OCEL field must be string: " + std::string(field)); return j.string(); }
OcelValue scalar(const Json& j, std::string_view field) {
  if (j.is_null()) return nullptr; if (j.is_bool()) return std::get<bool>(j.value); if (j.is_int()) return std::get<std::int64_t>(j.value); if (std::holds_alternative<double>(j.value)) return std::get<double>(j.value); if (j.is_string()) return j.string(); throw std::invalid_argument("OCEL attribute must be scalar: " + std::string(field));
}
// Round FB: an "ocel:"-prefixed key other than the frame's own columns (a
// vmap "ocel:activity", "ocel:eid" or "ocel:timestamp", an ovmap
// "ocel:type" or "ocel:oid") is an attribute column of read_ocel_json's
// frames (see parse_classic_reference), so the literal reading of the exact
// filters keeps it too (observed black-box: an OCEL 1.0 XML import's
// "ocel:d" went missing from every download of an exact filter result).
void attrs(const Json* j, std::vector<OcelAttribute>& out, std::string_view field,
           std::initializer_list<std::string_view> reserved) {
  if (!j) return; if (!j->is_object()) throw std::invalid_argument("OCEL attributes must be object: " + std::string(field));
  // Document order, as the reference's dict keeps it (its frame columns
  // follow first appearance).
  for (const auto& [key, value] : j->entries()) {
    if (std::find(reserved.begin(), reserved.end(), key) != reserved.end()) continue;
    out.push_back({key, scalar(value, key)});
  }
}
const Json::Object& obj(const Json& j, std::string_view field) { if (!j.is_object()) throw std::invalid_argument("OCEL field must be object: " + std::string(field)); return j.object(); }

std::size_t size_value(const Json& value, std::string_view field) {
  if (value.is_uint()) {
    const auto count = std::get<std::uint64_t>(value.value);
    if (count <= std::numeric_limits<std::size_t>::max())
      return static_cast<std::size_t>(count);
  }
  if (!value.is_int() || std::get<std::int64_t>(value.value) < 0 ||
      static_cast<std::uint64_t>(std::get<std::int64_t>(value.value)) >
          static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max()))
    throw std::invalid_argument("graph JSON field must be a non-negative integer: " +
                                std::string(field));
  return static_cast<std::size_t>(std::get<std::int64_t>(value.value));
}

double number_value(const Json& value, std::string_view field) {
  if (value.is_int()) return static_cast<double>(std::get<std::int64_t>(value.value));
  if (std::holds_alternative<double>(value.value)) {
    const auto result = std::get<double>(value.value);
    if (std::isfinite(result)) return result;
  }
  throw std::invalid_argument("graph JSON field must be a finite number: " +
                              std::string(field));
}

std::vector<std::string> string_array(const Json* raw,
                                      std::string_view field) {
  if (raw == nullptr) return {};
  if (!raw->is_array())
    throw std::invalid_argument("graph JSON field must be an array: " +
                                std::string(field));
  std::vector<std::string> result;
  result.reserve(raw->array().size());
  for (const auto& value : raw->array())
    result.push_back(str(value, field));
  return result;
}

std::vector<std::pair<std::string, std::string>> pair_array(
    const Json* raw, std::string_view field) {
  if (raw == nullptr) return {};
  if (!raw->is_array())
    throw std::invalid_argument("graph JSON field must be an array: " +
                                std::string(field));
  std::vector<std::pair<std::string, std::string>> result;
  result.reserve(raw->array().size());
  for (const auto& value : raw->array()) {
    if (!value.is_array() || value.array().size() != 2)
      throw std::invalid_argument("graph JSON pair must contain two strings: " +
                                  std::string(field));
    result.emplace_back(str(value.array()[0], field),
                        str(value.array()[1], field));
  }
  return result;
}

std::vector<std::tuple<std::string, std::string, std::string>> triple_array(
    const Json* raw, std::string_view field) {
  if (raw == nullptr) return {};
  if (!raw->is_array())
    throw std::invalid_argument("graph JSON field must be an array: " +
                                std::string(field));
  std::vector<std::tuple<std::string, std::string, std::string>> result;
  result.reserve(raw->array().size());
  for (const auto& value : raw->array()) {
    if (!value.is_array() || value.array().size() != 3)
      throw std::invalid_argument("graph JSON triple must contain three strings: " +
                                  std::string(field));
    result.emplace_back(str(value.array()[0], field),
                        str(value.array()[1], field),
                        str(value.array()[2], field));
  }
  return result;
}

std::vector<double> number_array(const Json* raw, std::string_view field) {
  if (raw == nullptr) return {};
  if (!raw->is_array())
    throw std::invalid_argument("graph JSON field must be an array: " +
                                std::string(field));
  std::vector<double> result;
  result.reserve(raw->array().size());
  for (const auto& value : raw->array()) result.push_back(number_value(value, field));
  return result;
}

using StandardAttributeTypes =
    std::map<std::string, std::map<std::string, std::string>>;

std::string lowercase(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(),
                 [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return value;
}

// Round EI: read_ocel2_json walks the file in this order (observed
// black-box): the eventTypes table (each entry's attribute names and types,
// then its name), the objectTypes table, the events (type, time, attributes'
// names and values, relationships' objectId and qualifier, then id), the
// objects (type, attributes' values and names, relationships, then id), and
// only then reads the event times (fromisoformat, a time that is no str
// raising AttributeError on .endswith). A missing key raises KeyError with
// the key, a relationship without a qualifier too, and empty or null
// attribute and relationship lists are skipped. Native named the field
// ("missing OCEL field: ...") and read relationships without a qualifier.
const Json& standard_key(const Json::Object& o, std::string_view key) {
  auto it = o.find(key);
  if (it == o.end()) throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(key));
  return it->second;
}
bool standard_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return std::get<bool>(value->value);
  if (value->is_int()) return std::get<std::int64_t>(value->value) != 0;
  if (std::holds_alternative<double>(value->value)) return std::get<double>(value->value) != 0.0;
  if (value->is_string()) return !value->string().empty();
  if (value->is_array()) return !value->array().empty();
  if (value->is_object()) return !value->object().empty();
  return true;
}
std::string python_json_type_name(const Json& value) {
  if (value.is_null()) return "NoneType";
  if (value.is_bool()) return "bool";
  if (std::holds_alternative<double>(value.value)) return "float";
  if (value.is_string()) return "str";
  if (value.is_array()) return "list";
  if (value.is_object()) return "dict";
  return "int";
}
std::int64_t iso_wall_microseconds(std::string_view original);

void parse_standard_type_table(const Json* raw, StandardAttributeTypes& types,
                               std::string_view field) {
  if (!raw) return;
  if (!raw->is_array())
    throw std::invalid_argument("OCEL " + std::string(field) +
                                " must be an array");
  for (const auto& entry : raw->array()) {
    const auto& descriptor = obj(entry, field);
    // read_ocel2_json takes a type listed twice from its last listing, an
    // attribute listed twice from its last entry, and reads a value whose
    // declared type is empty as undeclared; an empty type name is no error
    // (its events or objects are dropped later), observed black-box.
    // Round EI: the attributes are read before the name (pm4py assigns
    // types[et["name"]] = {x["name"]: x["type"] ...}).
    std::map<std::string, std::string> attributes;
    if (const auto* raw_attributes = optional(descriptor, "attributes")) {
      if (!raw_attributes->is_array())
        throw std::invalid_argument("OCEL type attributes must be an array");
      for (const auto& raw_attribute : raw_attributes->array()) {
        const auto& attribute = obj(raw_attribute, "type attributes[]");
        const auto attribute_name =
            str(standard_key(attribute, "name"), "attribute name");
        const auto attribute_type =
            str(standard_key(attribute, "type"), "attribute type");
        if (attribute_type.empty()) attributes.erase(attribute_name);
        else attributes.insert_or_assign(attribute_name, attribute_type);
      }
    }
    const auto name = str(standard_key(descriptor, "name"), "type name");
    types.insert_or_assign(name, std::move(attributes));
  }
}

// Round EY: whether a catalog type declares a date (as the native frames
// read one, see ocel_frame::declared_date).
bool date_declaration(std::string type) {
  for (auto& ch : type) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  return type.find("date") != std::string::npos || type.find("time") != std::string::npos;
}

// Round EY: read_ocel_json ignores a classic file's ocel:eventTypes and
// ocel:objectTypes, so a declared date or time attribute keeps the file's
// texts, a str column whose writers declare it "string" (observed
// black-box, probe ey p/d1.py), where the native frames read a declared
// date's timestamp texts as datetimes. A classic document's date
// declarations therefore read as "string", save in a transport of a log
// whose dates are datetimes (an OCEL 1.0 XML import, say), which says so
// with "minera:declaredDates".
bool declares_dates(const Ocel& log) {
  for (const auto* catalog : {&log.event_type_attributes, &log.object_type_attributes})
    for (const auto& [owner, attributes] : *catalog)
      for (const auto& [name, type] : attributes)
        if (date_declaration(type)) return true;
  return false;
}

void read_classic_dates_as_texts(Ocel& log) {
  for (auto* catalog : {&log.event_type_attributes, &log.object_type_attributes})
    for (auto& [owner, attributes] : *catalog)
      for (auto& [name, type] : attributes)
        if (date_declaration(type)) type = "string";
}

void parse_classic_type_catalog(const Json* raw, OcelTypeCatalog& catalog,
                                std::string_view field) {
  if (!raw) return;
  if (!raw->is_object())
    throw std::invalid_argument("OCEL " + std::string(field) +
                                " must be an object");
  // An empty type name is read (the reference readers ignore this catalog);
  // drop_empty_ocel_names removes it unless names are literal.
  for (const auto& [type, raw_attributes] : raw->object()) {
    const auto& attributes = obj(raw_attributes, field);
    auto& declared = catalog[type];
    // An empty attribute name is a name (read_ocel2_json keeps the column).
    for (const auto& [name, raw_type] : attributes) {
      const auto attribute_type = str(raw_type, "OCEL attribute type");
      if (attribute_type.empty())
        throw std::invalid_argument("OCEL attribute type is empty");
      const auto [it, inserted] = declared.emplace(name, attribute_type);
      if (!inserted && it->second != attribute_type)
        throw std::invalid_argument("conflicting OCEL attribute type");
    }
  }
}

const std::string* standard_attribute_type(const StandardAttributeTypes& types,
                                            std::string_view owner,
                                            std::string_view attribute) {
  const auto owner_it = types.find(std::string(owner));
  if (owner_it == types.end()) return nullptr;
  const auto attribute_it = owner_it->second.find(std::string(attribute));
  return attribute_it == owner_it->second.end() ? nullptr : &attribute_it->second;
}

// Mirrors the reference OCEL 2.0 JSON value coercion: the declared type is
// tried in reference order (date/time, float/double, int, bool) and a value
// that cannot be converted keeps its raw JSON scalar instead of failing.
OcelValue standard_scalar(const Json& value, std::string_view field,
                          const std::string* declared_type) {
  if (declared_type == nullptr || declared_type->empty())
    return scalar(value, field);
  const auto type = lowercase(*declared_type);
  if (value.is_null()) return nullptr;
  const auto trimmed = [](const std::string& text) {
    const auto first = text.find_first_not_of(" \t\n\r\f\v");
    if (first == std::string::npos) return std::string{};
    const auto last = text.find_last_not_of(" \t\n\r\f\v");
    return text.substr(first, last - first + 1);
  };
  if (type.find("date") != std::string::npos ||
      type.find("time") != std::string::npos) {
    if (value.is_string()) return value.string();
    return scalar(value, field);
  }
  if (type.find("float") != std::string::npos ||
      type.find("double") != std::string::npos || type == "number") {
    if (std::holds_alternative<double>(value.value))
      return std::get<double>(value.value);
    if (value.is_int())
      return static_cast<double>(std::get<std::int64_t>(value.value));
    if (value.is_bool()) return std::get<bool>(value.value) ? 1.0 : 0.0;
    if (value.is_string()) {
      const auto text = trimmed(value.string());
      // Round EK: float("nan") (any case, a sign allowed) is NaN, a missing
      // cell of the frame (observed black-box: the writers leave it out).
      // float("inf") stays the text (declared: the transport holds no
      // infinity).
      const auto unsigned_text = lowercase(!text.empty() && (text.front() == '+' || text.front() == '-')
                                               ? text.substr(1)
                                               : text);
      if (unsigned_text == "nan") return nullptr;
      if (!text.empty() && text.find_first_of("xXpP") == std::string::npos) {
        char* end = nullptr;
        const double number = std::strtod(text.c_str(), &end);
        if (end == text.c_str() + text.size() && std::isfinite(number))
          return number;
      }
    }
    return scalar(value, field);
  }
  if (type.find("int") != std::string::npos ||
      type.find("long") != std::string::npos) {
    if (value.is_int()) return std::get<std::int64_t>(value.value);
    if (value.is_bool()) return static_cast<std::int64_t>(std::get<bool>(value.value));
    if (value.is_string()) {
      auto text = trimmed(value.string());
      if (!text.empty() && text.front() == '+') text.erase(0, 1);
      std::int64_t result = 0;
      const auto parsed = std::from_chars(text.data(), text.data() + text.size(),
                                          result);
      if (!text.empty() && parsed.ec == std::errc() &&
          parsed.ptr == text.data() + text.size())
        return result;
    }
    if (std::holds_alternative<double>(value.value)) {
      // int(float) truncates toward zero.
      const double number = std::trunc(std::get<double>(value.value));
      if (std::isfinite(number) &&
          number >= static_cast<double>(std::numeric_limits<std::int64_t>::min()) &&
          number < 0x1p63)
        return static_cast<std::int64_t>(number);
    }
    return scalar(value, field);
  }
  if (type.find("bool") != std::string::npos) {
    if (value.is_bool()) return std::get<bool>(value.value);
    if (value.is_string()) {
      const auto text = lowercase(trimmed(value.string()));
      if (text == "true") return true;
      if (text == "false") return false;
      return !value.string().empty();  // bool(str): any non-empty text
    }
    if (value.is_int()) return std::get<std::int64_t>(value.value) != 0;
    if (std::holds_alternative<double>(value.value))
      return std::get<double>(value.value) != 0.0;
    return scalar(value, field);
  }
  return scalar(value, field);
}

// ---------------------------------------------------------------------------
// Round EE: read_ocel_json's reading of a classic OCEL JSON file (observed
// black-box with pm4py 2.7.22, pandas 3.0.5; probes and fuzz in the round-ee
// harness). The reference walks the objects first, then the events, each in
// file order, and raises Python's own errors on the way: an object takes its
// "ocel:type", "ocel:ovmap" and "ocel:o2o" in that order, an event its
// "ocel:timestamp" (fromisoformat after a trailing Z becomes "+00:00"),
// "ocel:activity", "ocel:vmap", "ocel:omap" and "ocel:typedOmap". A file
// without events then raises KeyError 'ocel:timestamp', the three global
// scopes are looked up (log, event, object) and the object changes read.
// Its frames are pandas frames built from those records, so a column's dtype
// comes from all its rows before any is dropped: an activity or object type
// that is no string is str() of the column's value (an int next to a float
// or a missing value is a float, "1.0"), a missing one (None, NaN) drops its
// event or object, and an int attribute value in such a column is a float.
std::int64_t iso_wall_microseconds(std::string_view original);

namespace classic_json {

[[noreturn]] void raise(const std::string& message) { throw std::invalid_argument(message); }

std::string key_error(std::string_view key) {
  return "KeyError: " + ocel_frame::python_str_repr(key);
}

// Python's type name of a value json.load built.
std::string type_name(const Json& value) {
  if (value.is_null()) return "NoneType";
  if (value.is_bool()) return "bool";
  if (value.is_int() || value.is_uint() || value.is_big_int()) return "int";
  if (std::holds_alternative<double>(value.value)) return "float";
  if (value.is_string()) return "str";
  if (value.is_array()) return "list";
  return "dict";
}

// Round EW: a qualifier of a document Minera wrote with
// "minera:typedQualifiers" may be a JSON int, float or (round EX) bool
// (OcelQualifierKind); nullopt for any other non-string value.
std::optional<std::pair<std::string, OcelQualifierKind>> typed_transport_qualifier(const Json& value);

std::string repr(const Json& value) {
  if (value.is_null()) return "None";
  if (value.is_bool()) return std::get<bool>(value.value) ? "True" : "False";
  if (value.is_int()) return std::to_string(std::get<std::int64_t>(value.value));
  if (value.is_uint()) return std::to_string(std::get<std::uint64_t>(value.value));
  if (value.is_big_int()) return std::get<JsonBigInt>(value.value).text;
  if (const auto* real = std::get_if<double>(&value.value)) return ocel_frame::float_repr(*real);
  if (value.is_string()) return ocel_frame::python_str_repr(value.string());
  std::string out;
  if (value.is_array()) {
    out = "[";
    for (std::size_t i = 0; i < value.array().size(); ++i) {
      if (i) out += ", ";
      out += repr(value.array()[i]);
    }
    return out + "]";
  }
  out = "{";
  for (std::size_t i = 0; i < value.entries().size(); ++i) {
    if (i) out += ", ";
    out += ocel_frame::python_str_repr(value.entries()[i].first) + ": " + repr(value.entries()[i].second);
  }
  return out + "}";
}

std::optional<std::pair<std::string, OcelQualifierKind>> typed_transport_qualifier(const Json& value) {
  if (value.is_int() || value.is_uint()) return std::pair{repr(value), OcelQualifierKind::kInt};
  if (const auto* real = std::get_if<double>(&value.value); real != nullptr && std::isfinite(*real))
    return std::pair{repr(value), OcelQualifierKind::kFloat};
  if (value.is_bool()) return std::pair{repr(value), OcelQualifierKind::kBool};
  return std::nullopt;
}

// container[key] for a str key.
const Json& getitem(const Json& container, const std::string& key) {
  if (container.is_object()) {
    const auto found = container.object().find(key);
    if (found == container.object().end()) raise(key_error(key));
    return found->second;
  }
  if (container.is_array()) raise("list indices must be integers or slices, not str");
  if (container.is_string()) raise("string indices must be integers, not 'str'");
  raise("'" + type_name(container) + "' object is not subscriptable");
}

// needle in container.
bool contains(const Json& container, std::string_view needle) {
  if (container.is_object()) return container.object().count(needle) != 0;
  if (container.is_array())
    return std::any_of(container.array().begin(), container.array().end(),
                       [&](const Json& item) { return item.is_string() && item.string() == needle; });
  if (container.is_string()) return container.string().find(needle) != std::string::npos;
  raise("argument of type '" + type_name(container) + "' is not iterable");
}

// The text a value names as a key of a dict of str keys (x in d, d[x]): a
// str matches by its text, a list or dict raises, any other value matches
// nothing.
const std::string* hashable_text(const Json& value) {
  if (value.is_array()) raise("unhashable type: 'list'");
  if (value.is_object()) raise("unhashable type: 'dict'");
  return value.is_string() ? &value.string() : nullptr;
}

// for item in value: a list's items, a dict's keys, a str's characters.
template <class F>
void for_each_item(const Json& value, F&& visit) {
  if (value.is_array()) {
    for (const auto& item : value.array()) visit(item);
  } else if (value.is_object()) {
    for (const auto& [key, item] : value.entries()) visit(Json{key});
  } else if (value.is_string()) {
    const auto& text = value.string();
    for (std::size_t p = 0; p < text.size();) {
      const auto lead = static_cast<unsigned char>(text[p]);
      const std::size_t length = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
      visit(Json{text.substr(p, length)});
      p += length;
    }
  } else {
    raise("'" + type_name(value) + "' object is not iterable");
  }
}

// for key in container: container[key], for "ocel:objects" and "ocel:events".
template <class F>
void for_each_entry(const Json& container, F&& visit) {
  if (container.is_object()) {
    for (const auto& [key, item] : container.entries()) visit(key, item);
    return;
  }
  if (container.is_array()) {
    if (container.array().empty()) return;
    const auto& first = container.array().front();
    if (first.is_int() || first.is_bool() || first.is_uint() || first.is_big_int())
      raise("OCEL JSON lists entries by position: read_ocel_json indexes the list with its own "
            "items, which a native OCEL does not read");
    raise("list indices must be integers or slices, not " + type_name(first));
  }
  if (container.is_string()) {
    if (container.string().empty()) return;
    raise("string indices must be integers, not 'str'");
  }
  raise("'" + type_name(container) + "' object is not iterable");
}

// The dtype pandas gives a column built from records of these values.
struct Column {
  bool text = false, container = false, boolean = false, integer = false;
  bool big_unsigned = false, big_other = false, real = false, missing = false, negative = false;
  void observe(const Json* value) {
    if (value == nullptr || value->is_null()) { missing = true; return; }
    if (value->is_string()) text = true;
    else if (value->is_array() || value->is_object()) container = true;
    else if (value->is_bool()) boolean = true;
    else if (value->is_int()) {
      integer = true;
      negative = negative || std::get<std::int64_t>(value->value) < 0;
    } else if (value->is_uint()) big_unsigned = true;
    else if (value->is_big_int()) {
      const auto& digits = std::get<JsonBigInt>(value->value).text;
      const bool fits = digits.front() != '-' &&
                        (digits.size() < 20 || (digits.size() == 20 && digits <= "18446744073709551615"));
      (fits ? big_unsigned : big_other) = true;
    } else real = true;
  }
  // What the values of another part of the column showed.
  void join(const Column& part) {
    text |= part.text, container |= part.container, boolean |= part.boolean, integer |= part.integer;
    big_unsigned |= part.big_unsigned, big_other |= part.big_other, real |= part.real;
    missing |= part.missing, negative |= part.negative;
  }
  enum class Kind { kObject, kBool, kInt, kFloat };
  [[nodiscard]] Kind kind() const {
    if (text || container) return Kind::kObject;
    if (boolean) return integer || big_unsigned || big_other || real || missing ? Kind::kObject : Kind::kBool;
    // An integer past 64 bits keeps the column of Python objects; one that
    // fits uint64 reads as float next to floats or missing values, and as
    // uint64 next to non-negative integers only.
    if (big_other) return Kind::kObject;
    if (big_unsigned) return negative ? Kind::kObject : real || missing ? Kind::kFloat : Kind::kInt;
    if (integer || real) return real || missing ? Kind::kFloat : Kind::kInt;
    return Kind::kObject;
  }
};

bool missing_value(const Json& value) {
  if (value.is_null()) return true;
  const auto* real = std::get_if<double>(&value.value);
  return real != nullptr && std::isnan(*real);
}

// A number of a float column as that column holds it (the nearest double).
std::optional<double> float_cell(const Json& value) {
  if (value.is_int()) return static_cast<double>(std::get<std::int64_t>(value.value));
  if (value.is_uint()) return static_cast<double>(std::get<std::uint64_t>(value.value));
  if (value.is_big_int()) return std::strtod(std::get<JsonBigInt>(value.value).text.c_str(), nullptr);
  if (const auto* real = std::get_if<double>(&value.value)) return *real;
  return std::nullopt;
}

// astype(str) of a cell of a column of `kind`: nullopt for a missing one.
std::optional<std::string> column_str(const Json& value, Column::Kind kind) {
  if (missing_value(value)) return std::nullopt;
  if (kind == Column::Kind::kFloat)
    if (const auto real = float_cell(value)) return ocel_frame::float_repr(*real);
  return value.is_string() ? value.string() : repr(value);
}

// Round EX: a qualifier as read_ocel2_json's and read_ocel_json's frames
// hold it (observed black-box, probes ex p/p1.py..p5c.py): the relations
// and O2O frames are built from records, so the qualifier column's dtype
// comes from every row the frame is built from (`kind`, a Column over
// them): a str stays a str and a missing qualifier (None, NaN, or an
// omap entry without one) reads as ''; an int is an int in an int64 or
// object column and a float next to floats or missing qualifiers; a bool
// stays a bool. A list, a dict, an integer past 64 bits or an infinite
// float is refused (`refusal` names it).
std::pair<std::string, OcelQualifierKind> frame_qualifier(const Json* value, Column::Kind kind,
                                                          std::string& refusal) {
  if (value == nullptr || missing_value(*value)) return {std::string(), OcelQualifierKind::kStr};
  if (value->is_string()) return {value->string(), OcelQualifierKind::kStr};
  if (value->is_bool()) return {repr(*value), OcelQualifierKind::kBool};
  if (value->is_array() || value->is_object()) {
    refusal = "is a " + type_name(*value) + " (" + repr(*value) + "), which pandas keeps as a Python object";
    return {std::string(), OcelQualifierKind::kStr};
  }
  if (value->is_uint() || value->is_big_int()) {
    refusal = "is an integer past 64 bits (" + repr(*value) + ")";
    return {std::string(), OcelQualifierKind::kStr};
  }
  if (const auto* real = std::get_if<double>(&value->value); real != nullptr && !std::isfinite(*real)) {
    refusal = "is an infinite float (" + repr(*value) + ")";
    return {std::string(), OcelQualifierKind::kStr};
  }
  if (kind == Column::Kind::kFloat) return {ocel_frame::float_repr(*float_cell(*value)), OcelQualifierKind::kFloat};
  return {repr(*value), value->is_int() ? OcelQualifierKind::kInt : OcelQualifierKind::kFloat};
}

// Round EY: the qualifier dtype of a frame column of `kind` (see
// Ocel::relation_qualifier_dtype; an object column is kStr).
OcelQualifierKind frame_qualifier_dtype(Column::Kind kind) {
  switch (kind) {
    case Column::Kind::kBool: return OcelQualifierKind::kBool;
    case Column::Kind::kInt: return OcelQualifierKind::kInt;
    case Column::Kind::kFloat: return OcelQualifierKind::kFloat;
    case Column::Kind::kObject: break;
  }
  return OcelQualifierKind::kStr;
}

// Round EY: the readers fill a missing qualifier with '' after dropping
// the rows of empty ids, empty types and missing activities and before
// dropping dangling links and unrelated or empty-typed objects' links, so a
// missing qualifier left at that point makes an int, float or bool column
// an object one (observed black-box, probes ey p/e5.py, p/e6.py).
OcelQualifierKind filled_qualifier_dtype(Column::Kind kind, bool filled) {
  return filled ? OcelQualifierKind::kStr : frame_qualifier_dtype(kind);
}

// A vmap, ovmap or change value: the native value, or the reason it cannot
// be one (a list, dict or integer past 64 bits stays a Python object in the
// reference frame).
struct CellValue {
  OcelValue value;
  std::string unrepresentable;
};

CellValue cell_value(const Json& value) {
  if (value.is_array() || value.is_object())
    return {nullptr, "is a " + type_name(value) + " (" + repr(value) + "), which pandas keeps as a Python object"};
  if (value.is_big_int() || value.is_uint())
    return {nullptr, "is an integer past 64 bits (" + repr(value) + ")"};
  if (value.is_null()) return {nullptr, {}};
  if (value.is_bool()) return {std::get<bool>(value.value), {}};
  if (value.is_int()) return {std::get<std::int64_t>(value.value), {}};
  if (const auto* real = std::get_if<double>(&value.value)) return {*real, {}};
  return {value.string(), {}};
}

// One table of attribute rows (events, objects or changes) with its columns.
struct AttributeRows {
  struct Row {
    std::vector<std::pair<std::string, const Json*>> values;
  };
  std::vector<Row> rows;
  std::vector<std::string> names;
  std::unordered_map<std::string, Column> columns;
  void finish() {
    for (const auto& row : rows)
      for (const auto& [key, value] : row.values)
        if (!columns.count(key)) { names.push_back(key); columns[key]; }
    for (const auto& name : names) {
      auto& column = columns[name];
      for (const auto& row : rows) {
        const Json* cell = nullptr;
        for (const auto& [key, value] : row.values) if (key == name) cell = value;
        column.observe(cell);
      }
    }
  }
  // A cell of column `key` as the frame holds it.
  [[nodiscard]] CellValue cell(const std::string& key, const Json& raw) const {
    if (columns.at(key).kind() == Column::Kind::kFloat)
      if (const auto real = float_cell(raw)) return {*real, {}};
    return cell_value(raw);
  }
  // The row's attributes as the frame holds them; `bad` takes the reason a
  // value cannot be held.
  std::vector<OcelAttribute> attributes(std::size_t index, std::string& bad) const {
    std::vector<OcelAttribute> out;
    for (const auto& [key, raw] : rows[index].values) {
      auto value = cell(key, *raw);
      if (!value.unrepresentable.empty() && bad.empty()) bad = "value '" + key + "' " + value.unrepresentable;
      out.push_back({key, std::move(value.value)});
    }
    return out;
  }
};

// Round EM: a transport's frame hint (OcelFrameHint, "minera:frameHints")
// types a frame's columns too: the dropped rows' value kinds and their
// missing cells. The changes frame's hint also holds the cells a change row
// has in the other fields' columns (no rows of their own), which fill the
// missing cells of the transport's rows there.
void apply_transport_frame_hint(const Json* hints, const char* name, AttributeRows& rows, bool changes) {
  if (hints == nullptr || !hints->is_object()) return;
  const auto* hint = optional(hints->object(), name);
  if (hint == nullptr || !hint->is_object()) return;
  std::size_t dropped_rows = 0;
  if (const auto* count = optional(hint->object(), "rows"); count != nullptr && count->is_int())
    dropped_rows = static_cast<std::size_t>(std::max<std::int64_t>(0, std::get<std::int64_t>(count->value)));
  std::unordered_map<std::string, std::pair<std::int64_t, std::int64_t>> dropped;  // kinds, present
  if (const auto* list = optional(hint->object(), "dropped"); list != nullptr && list->is_array())
    for (const auto& item : list->array())
      if (item.is_array() && (item.array().size() == 3 || item.array().size() == 4) && item.array()[0].is_string() &&
          item.array()[1].is_int() && item.array()[2].is_int())
        dropped[item.array()[0].string()] = {std::get<std::int64_t>(item.array()[1].value),
                                             std::get<std::int64_t>(item.array()[2].value)};
  for (auto& [key, column] : rows.columns) {
    const auto found = dropped.find(key);
    const std::int64_t kinds = found == dropped.end() ? 0 : found->second.first;
    const std::int64_t present = found == dropped.end() ? 0 : found->second.second;
    if (kinds & (kOcelHintString | kOcelHintNaiveDate | kOcelHintAwareDate | kOcelHintNone)) column.text = true;
    if (kinds & kOcelHintBool) column.boolean = true;
    if (kinds & kOcelHintInt) column.integer = true;
    if (kinds & kOcelHintFloat) column.real = true;
    if (!changes) {
      if (present < static_cast<std::int64_t>(dropped_rows)) column.missing = true;
      continue;
    }
    // A change row lacking the column has a cell there only among the
    // hint's; its own field's null value stays missing.
    std::int64_t lacking = 0;
    bool null_value = false;
    for (const auto& row : rows.rows) {
      const auto cell = std::find_if(row.values.begin(), row.values.end(),
                                     [&](const auto& value) { return value.first == key; });
      if (cell == row.values.end()) ++lacking;
      else null_value = null_value || cell->second == nullptr || cell->second->is_null();
    }
    column.missing = null_value || lacking + static_cast<std::int64_t>(dropped_rows) > present;
  }
}

}  // namespace classic_json

// `lenient_times`: a transport that says it holds event times read_ocel_json
// cannot read (see serialize_ocel_json) keeps them for the file-order sort;
// `lenient_change_times` likewise keeps the change times as written (an
// OCEL 2.0 JSON import's NaT change time, round EJ).
// `require_events`: the file is read as the reference reads it (no
// keepUnrelated or untypedRelations marker), so a file without events
// raises before the global scopes are looked up. `keep_unrelated`: a
// transport keeping events and objects without relations (the reference's
// filtering by relations is left out).
//
// The reference then drops, in each frame on its own, the rows with a
// missing or empty id, activity or type (the relations frame by the event's
// and object's own values), keeps the events and objects some remaining
// relation names, and then the relations whose event and object remain
// (observed black-box: an event an ovmap "ocel:oid" or "ocel:type" takes
// from the objects frame stays without relations). A row whose frame cell
// disagrees with the relations frame, or holds what a native OCEL cannot,
// is refused when it remains.
struct ClassicListing {
  bool objects = false, relations = false;  // the file lists any (before the filtering)
  bool o2o = false;                         // round EO: any object link (Ocel::untyped_o2o)
};

// Round FA: a transport's change text marks (OcelObjectChange::text): the
// document's "minera:textChanges" and a change's (or a change entry's)
// "minera:text".
bool transport_text_changes(const Json::Object& root) {
  const auto* marker = optional(root, "minera:textChanges");
  if (marker == nullptr) return false;
  if (!marker->is_bool()) throw std::invalid_argument("minera:textChanges must be boolean");
  return std::get<bool>(marker->value);
}
bool transport_change_text(const Json::Object& entry) {
  const auto* marker = optional(entry, "minera:text");
  if (marker == nullptr) return false;
  if (!marker->is_bool()) throw std::invalid_argument("minera:text must be boolean");
  return std::get<bool>(marker->value);
}

// Round EL: a transport's "minera:rawTime" of an event or change (see
// OcelRawTime): "str", "int", "float" or "nan".
OcelRawTime transport_raw_time(const Json* marker) {
  if (marker == nullptr) return OcelRawTime::kNone;
  if (!marker->is_string()) throw std::invalid_argument("minera:rawTime must be str, int, float, nan or none");
  const auto& kind = marker->string();
  if (kind == "str") return OcelRawTime::kStr;
  if (kind == "int") return OcelRawTime::kInt;
  if (kind == "float") return OcelRawTime::kFloat;
  if (kind == "nan") return OcelRawTime::kNaN;
  if (kind == "none") return OcelRawTime::kNull;  // round EN
  throw std::invalid_argument("minera:rawTime must be str, int, float, nan or none");
}

// The global scopes (any value; a dict's scalars are read).
void read_classic_scopes(const Json& root_json, Ocel& log) {
  using namespace classic_json;
  for (const auto& category : {"ocel:global-log", "ocel:global-event", "ocel:global-object"}) {
    const Json& scope = getitem(root_json, category);
    if (!scope.is_object()) continue;
    for (const auto& [key, value] : scope.entries()) {
      if (value.is_scalar()) log.globals[std::string(category) + "." + key] = scalar(value, key);
    }
  }
  log.global_event_scope = true;
  log.global_object_scope = true;
}

// Object changes: a frame of their records, so a value column's dtype
// comes from every change row (other fields' rows are missing cells),
// also those of objects the file does not list, which are dropped. A
// change has its object's type whatever its own "ocel:type" says.
struct ClassicChange {
  std::size_t object;
  std::string time, field;
  OcelValue value;
  std::string refusal;  // why a native OCEL cannot hold it, if it remains
  OcelRawTime raw_time = OcelRawTime::kNone;
  std::vector<OcelAttribute> cells;  // round EN: see OcelObjectChange::cells
  bool text = false;                 // round FA: see OcelObjectChange::text
};
// `object_at` gives an id's place among the objects the file lists.
template <typename ObjectAt>
std::vector<ClassicChange> read_classic_changes(const Json::Object& root, bool no_objects, const ObjectAt& object_at,
                                                bool lenient_change_times, bool text_changes) {
  using namespace classic_json;
  std::vector<ClassicChange> changes;
  if (const auto* raw_changes = optional(root, "ocel:objectChanges"); raw_changes && !raw_changes->is_null()) {
    if (raw_changes->is_object()) {
      const auto& columns = raw_changes->entries();
      const bool scalars = std::all_of(columns.begin(), columns.end(), [](const auto& column) {
        return column.second.is_scalar() || column.second.is_big_int();
      });
      raise(scalars && !columns.empty() ? "If using all scalar values, you must pass an index"
                                                  : "OCEL JSON ocel:objectChanges must be a list of changes");
    }
    if (!raw_changes->is_array()) raise("DataFrame constructor not properly called!");
    // pandas builds the changes frame from records when the first entry is
    // a dict, taking dict(entry) of each (an empty str or list is an empty
    // row); any other first entry gives a frame without an "ocel:oid"
    // column (observed black-box).
    static const Json empty_entry{Json::Object{}};
    std::vector<const Json*> entries;
    const auto& list = raw_changes->array();
    const bool records = list.empty() || list.front().is_object();
    for (const auto& entry : list) {
      if (!records) break;
      if (entry.is_object()) {
        entries.push_back(&entry);
      } else if (entry.is_string() || entry.is_array()) {
        if (entry.is_string() ? entry.string().empty() : entry.array().empty()) {
          entries.push_back(&empty_entry);
        } else if (entry.is_string()) {
          raise("dictionary update sequence element #0 has length 1; 2 is required");
        } else {
          raise("OCEL JSON object change " + repr(entry) +
                ": pm4py reads a list of key-value pairs as a dict, which Minera does not read");
        }
      } else {
        raise("'" + type_name(entry) + "' object is not iterable");
      }
    }
    // Changes join the objects frame, which a file listing no object has
    // without columns (observed).
    if (no_objects && !list.empty())
      raise("KeyError: \"None of [Index(['ocel:oid', 'ocel:type'], dtype='str')] are in the [columns]\"");
    if (!records) raise(key_error("ocel:oid"));
    if (!entries.empty() && std::none_of(entries.begin(), entries.end(), [](const Json* entry) {
          return entry->object().count("ocel:oid") != 0;
        }))
      raise(key_error("ocel:oid"));
    // The columns hold every row: the ids read as str (by the column's
    // dtype), a time pm4py cannot read (or one that is no str) leaves every
    // time as given, and each value column takes its dtype over all rows,
    // the rows of unknown objects included (observed).
    Column ids;
    bool raw_times = false;
    AttributeRows change_rows;
    const auto readable_time = [](const std::string& text) {
      try {
        (void)iso_wall_microseconds(text);
        return true;
      } catch (const std::invalid_argument&) {
        return false;
      }
    };
    for (const auto* entry : entries) {
      const auto& change = entry->object();
      ids.observe(optional(change, "ocel:oid"));
      if (const auto* time = optional(change, "ocel:timestamp"); time && !missing_value(*time))
        raw_times = raw_times || (!lenient_change_times && (!time->is_string() || !readable_time(time->string())));
      AttributeRows::Row row;
      for (const auto& [key, value] : entry->entries())
        if (key != "ocel:oid" && key != "ocel:type" && key != "ocel:timestamp" && key != "ocel:field" &&
            !(lenient_change_times && key == "minera:rawTime") && !(text_changes && key == "minera:text"))
          row.values.emplace_back(key, &value);
      change_rows.rows.push_back(std::move(row));
    }
    change_rows.finish();
    apply_transport_frame_hint(optional(root, "minera:frameHints"), "changes", change_rows, true);
    for (const auto* entry : entries) {
      const auto& change = entry->object();
      const auto* raw_id = optional(change, "ocel:oid");
      if (raw_id == nullptr) continue;
      const auto id = column_str(*raw_id, ids.kind());
      if (!id) continue;
      const std::optional<std::size_t> found = object_at(*id);
      if (!found) continue;  // the reference drops it
      // The change takes its object's type whatever its own "ocel:type"
      // says; an id that is no str finds no type (the change keeps NaN).
      ClassicChange raw{*found, {}, {}, nullptr, {}};
      if (lenient_change_times) raw.raw_time = transport_raw_time(optional(change, "minera:rawTime"));
      if (text_changes) raw.text = transport_change_text(change);
      const auto refuse = [&](const std::string& why) {
        if (raw.refusal.empty())
          raw.refusal = "OCEL JSON object change of " + *id + ": " + why + ", which a native OCEL cannot hold";
      };
      if (!raw_id->is_string()) refuse("its id " + repr(*raw_id) + " is no str, so pm4py gives it no object type");
      const auto* time = optional(change, "ocel:timestamp");
      if (time == nullptr || missing_value(*time)) {
        refuse("it has no time (pm4py keeps NaT)");
      } else if (!time->is_string()) {
        refuse("its time " + repr(*time) + " is no str");
      } else {
        raw.time = time->string();
        if (raw_times && readable_time(raw.time))
          refuse("pm4py keeps its time '" + raw.time + "' as text next to a time it cannot read");
      }
      const auto* field = optional(change, "ocel:field");
      if (field == nullptr || missing_value(*field)) {
        refuse("it names no field");
      } else if (!field->is_string()) {
        refuse("its field " + repr(*field) + " is no str");
      } else {
        raw.field = field->string();
        if (raw.field == "ocel:oid") {
          raw.value = *id;
        } else if (raw.field == "ocel:field") {
          raw.value = raw.field;
        } else if (raw.field == "ocel:type" || raw.field == "ocel:timestamp") {
          refuse("its field names the frame column " + raw.field);
        } else if (const auto* cell = optional(change, raw.field)) {
          // A field without its value keeps NaN (null natively).
          auto value = change_rows.cell(raw.field, *cell);
          if (!value.unrepresentable.empty()) refuse("value '" + raw.field + "' " + value.unrepresentable);
          else raw.value = std::move(value.value);
        }
      }
      // Round EN: the entry's other non-null keys are the row's other cells
      // (OcelObjectChange::cells); one native cannot hold stays a column
      // type only, as before.
      for (const auto& [key, cell_json] : entry->entries()) {
        if (key == "ocel:oid" || key == "ocel:type" || key == "ocel:timestamp" || key == "ocel:field" ||
            key == raw.field || key.starts_with("minera:"))
          continue;
        if (missing_value(cell_json)) continue;
        auto value = change_rows.cell(key, cell_json);
        if (!value.unrepresentable.empty() || std::holds_alternative<std::nullptr_t>(value.value)) continue;
        raw.cells.push_back({key, std::move(value.value)});
      }
      changes.push_back(std::move(raw));
    }
  }
  return changes;
}

Ocel parse_classic_reference(const Json& root_json, bool repeated_relations, bool lenient_times,
                             bool require_events, bool keep_unrelated, ClassicListing& listing,
                             bool lenient_change_times = false, bool typed_qualifiers = false) {
  using namespace classic_json;
  const auto& root = root_json.object();
  const bool text_changes = transport_text_changes(root);  // round FA
  Ocel log;
  parse_classic_type_catalog(optional(root, "ocel:objectTypes"), log.object_type_attributes, "ocel:objectTypes");
  parse_classic_type_catalog(optional(root, "ocel:eventTypes"), log.event_type_attributes, "ocel:eventTypes");

  // Objects.
  // An ovmap "ocel:oid" or "ocel:type" (a vmap "ocel:eid" or
  // "ocel:activity") takes the objects-frame (events-frame) cell while the
  // relations frame keeps the object's (event's) own value (observed): a
  // type or activity read so must agree with the relations frame's (else
  // refused when the row remains), and an id that names no related
  // object (event) drops the row from the filtered frames.
  struct RawObject {
    std::string id;
    const Json* type;
    const Json* frame_type;
    const Json* frame_id;
  };
  std::vector<RawObject> objects;
  AttributeRows object_rows;
  struct RawLink {
    std::string source;
    const Json* target;
    const Json* qualifier;
  };
  std::vector<RawLink> links;
  std::unordered_map<std::string, std::size_t> object_index;
  for_each_entry(getitem(root_json, "ocel:objects"), [&](const std::string& id, const Json& raw) {
    const Json& type = getitem(raw, "ocel:type");
    const Json& ovmap = getitem(raw, "ocel:ovmap");
    if (!ovmap.is_object()) raise("'" + type_name(ovmap) + "' object has no attribute 'items'");
    AttributeRows::Row row;
    const Json* frame_type = &type;
    const Json* frame_id = nullptr;
    for (const auto& [key, value] : ovmap.entries()) {
      if (key == "ocel:type") frame_type = &value;
      else if (key == "ocel:oid") frame_id = &value;
      else row.values.emplace_back(key, &value);
    }
    if (const auto* o2o = optional(raw.object(), "ocel:o2o")) {
      for_each_item(*o2o, [&](const Json& entry) {
        const Json& target = getitem(entry, "ocel:oid");
        const Json& qualifier = getitem(entry, "ocel:qualifier");
        links.push_back({id, &target, &qualifier});
      });
    }
    // A repeated id is one dict entry (json.load), so ids are unique here.
    object_index.emplace(id, objects.size());
    objects.push_back({id, &type, frame_type, frame_id});
    object_rows.rows.push_back(std::move(row));
  });

  // Events.
  struct RawEvent {
    std::string id;
    const Json* activity;
    const Json* frame_activity;
    const Json* frame_id;
    const Json* frame_time;  // a vmap "ocel:timestamp", raw in the events frame
    std::string time;
    std::vector<std::size_t> relations;  // indices into `relations` below
    OcelRawTime raw_time = OcelRawTime::kNone;
  };
  std::vector<RawEvent> events;
  AttributeRows event_rows;
  struct RawRelation {
    std::size_t event, object;
    const Json* qualifier = nullptr;
  };
  std::vector<RawRelation> relations;
  for_each_entry(getitem(root_json, "ocel:events"), [&](const std::string& id, const Json& raw) {
    const Json& time = getitem(raw, "ocel:timestamp");
    if (!time.is_string()) raise("'" + type_name(time) + "' object has no attribute 'endswith'");
    if (!lenient_times) (void)iso_wall_microseconds(time.string());
    const Json& activity = getitem(raw, "ocel:activity");
    const Json& vmap = getitem(raw, "ocel:vmap");
    if (!vmap.is_object()) raise("'" + type_name(vmap) + "' object has no attribute 'items'");
    AttributeRows::Row row;
    const Json* frame_activity = &activity;
    const Json* frame_id = nullptr;
    const Json* frame_time = nullptr;
    for (const auto& [key, value] : vmap.entries()) {
      if (key == "ocel:activity") frame_activity = &value;
      else if (key == "ocel:eid") frame_id = &value;
      else if (key == "ocel:timestamp") frame_time = &value;
      else row.values.emplace_back(key, &value);
    }
    const auto event_index = events.size();
    events.push_back({id, &activity, frame_activity, frame_id, frame_time, time.string(), {}});
    auto& event = events.back();
    if (lenient_times) event.raw_time = transport_raw_time(optional(raw.object(), "minera:rawTime"));
    std::unordered_map<std::string, std::vector<std::size_t>> related;
    for_each_item(getitem(raw, "ocel:omap"), [&](const Json& item) {
      const auto* oid = hashable_text(item);
      if (oid == nullptr) return;
      const auto found = object_index.find(*oid);
      // The reference drops a relation to an object the file does not list.
      if (found == object_index.end()) return;
      auto& seen = related[*oid];
      if (!seen.empty() && !repeated_relations) return;
      seen.push_back(relations.size());
      event.relations.push_back(relations.size());
      relations.push_back({event_index, found->second, nullptr});
    });
    if (const auto* typed = optional(raw.object(), "ocel:typedOmap")) {
      std::unordered_map<std::string, std::size_t> assigned;
      for_each_item(*typed, [&](const Json& entry) {
        if (!contains(entry, "ocel:oid")) return;
        const auto* oid = hashable_text(getitem(entry, "ocel:oid"));
        if (oid == nullptr) return;
        const auto found = related.find(*oid);
        // A qualifier only qualifies a relation the omap made.
        if (found == related.end()) return;
        const Json& qualifier = getitem(entry, "ocel:qualifier");
        if (repeated_relations) {
          const auto index = assigned[*oid]++;
          if (index < found->second.size()) relations[found->second[index]].qualifier = &qualifier;
          else {
            event.relations.push_back(relations.size());
            relations.push_back({event_index, object_index.at(*oid), &qualifier});
          }
        } else {
          for (const auto index : found->second) relations[index].qualifier = &qualifier;
        }
      });
    }
    event_rows.rows.push_back(std::move(row));
  });
  if (require_events && events.empty()) raise(key_error("ocel:timestamp"));
  // The events frame sorts its time column: a vmap "ocel:timestamp" puts
  // its raw value there (a null is NaT), a list or dict
  // cannot be hashed, and a number or boolean next to a parsed time raises.
  // A text next to one leaves the column of Python objects (observed).
  bool parsed_times = false, number_times = false, text_times = false;
  for (const auto& event : events) {
    if (event.frame_time == nullptr) {
      parsed_times = true;
      continue;
    }
    const auto& time = *event.frame_time;
    if (time.is_array() || time.is_object()) (void)hashable_text(time);
    if (time.is_string()) text_times = true;
    else if (!missing_value(time)) number_times = true;
  }
  if (parsed_times && number_times)
    raise("'values' is not ordered, please explicitly specify the categories order by passing in a "
          "categories argument.");

  read_classic_scopes(root_json, log);
  auto changes = read_classic_changes(
      root, objects.empty(),
      [&](const std::string& id) {
        const auto found = object_index.find(id);
        return found == object_index.end() ? std::optional<std::size_t>{} : std::optional<std::size_t>{found->second};
      },
      lenient_change_times, text_changes);

  // The frames' columns and texts.
  Column activities, types, relation_activities, relation_types;
  for (const auto& event : events) activities.observe(event.frame_activity);
  for (const auto& object : objects) types.observe(object.frame_type);
  for (const auto& relation : relations) {
    relation_activities.observe(events[relation.event].activity);
    relation_types.observe(objects[relation.object].type);
  }
  event_rows.finish();
  object_rows.finish();
  // Round EM: a transport's frame hints (OcelFrameHint, "minera:frameHints")
  // type its columns too: the dropped rows' value kinds, and their missing
  // cells (apply_transport_frame_hint).
  apply_transport_frame_hint(optional(root, "minera:frameHints"), "events", event_rows, false);
  apply_transport_frame_hint(optional(root, "minera:frameHints"), "objects", object_rows, false);
  const auto nonempty = [](const std::optional<std::string>& text) { return text && !text->empty(); };
  // A frame id: the row's own, or the override (missing drops the row; a
  // value that is no str is refused if its row remains).
  const auto frame_id = [](const Json* override_id, const std::string& own) -> std::optional<std::string> {
    if (override_id == nullptr) return own;
    if (override_id->is_string()) return override_id->string();
    if (missing_value(*override_id)) return std::nullopt;
    return "\x01" + repr(*override_id);
  };
  std::vector<std::optional<std::string>> event_activity(events.size()), event_frame_id(events.size()),
      relation_activity(events.size());
  std::vector<std::optional<std::string>> object_type(objects.size()), object_frame_id(objects.size()),
      relation_type(objects.size());
  for (std::size_t i = 0; i < events.size(); ++i) {
    event_activity[i] = column_str(*events[i].frame_activity, activities.kind());
    event_frame_id[i] = frame_id(events[i].frame_id, events[i].id);
    if (!events[i].relations.empty())
      relation_activity[i] = column_str(*events[i].activity, relation_activities.kind());
  }
  std::vector<bool> object_related(objects.size(), false);
  for (const auto& relation : relations) object_related[relation.object] = true;
  for (std::size_t i = 0; i < objects.size(); ++i) {
    object_type[i] = column_str(*objects[i].frame_type, types.kind());
    object_frame_id[i] = frame_id(objects[i].frame_id, objects[i].id);
    if (object_related[i])
      relation_type[i] = column_str(*objects[i].type, relation_types.kind());
  }

  // The reference's filtering (see above).
  listing.objects = !objects.empty();
  listing.relations = !relations.empty();
  std::vector<bool> relation_kept(relations.size());
  std::unordered_set<std::string> related_event_ids, related_object_ids;
  for (std::size_t r = 0; r < relations.size(); ++r) {
    const auto& relation = relations[r];
    relation_kept[r] = !events[relation.event].id.empty() && nonempty(relation_activity[relation.event]) &&
                       !objects[relation.object].id.empty() && nonempty(relation_type[relation.object]);
    if (!relation_kept[r]) continue;
    related_event_ids.insert(events[relation.event].id);
    related_object_ids.insert(objects[relation.object].id);
  }
  std::vector<bool> event_kept(events.size()), object_kept(objects.size());
  std::unordered_set<std::string> frame_event_ids, frame_object_ids;
  for (std::size_t i = 0; i < events.size(); ++i) {
    event_kept[i] = nonempty(event_frame_id[i]) && nonempty(event_activity[i]) &&
                    (keep_unrelated || related_event_ids.count(*event_frame_id[i]));
    if (event_kept[i]) frame_event_ids.insert(*event_frame_id[i]);
  }
  for (std::size_t i = 0; i < objects.size(); ++i) {
    object_kept[i] = nonempty(object_frame_id[i]) && nonempty(object_type[i]) &&
                     (keep_unrelated || related_object_ids.count(*object_frame_id[i]));
    if (object_kept[i]) frame_object_ids.insert(*object_frame_id[i]);
  }
  // When no relation keeps both its event and its object, the frames keep
  // no event and no object either (observed: an event whose only object the
  // objects frame drops stays when another relation remains, and goes with
  // the last one).
  const bool relation_remains = std::any_of(relations.begin(), relations.end(), [&, r = std::size_t{0}](const RawRelation& relation) mutable {
    const bool kept = relation_kept[r++];
    return kept && frame_event_ids.count(events[relation.event].id) && frame_object_ids.count(objects[relation.object].id);
  });
  if (!keep_unrelated && !relation_remains) {
    std::fill(event_kept.begin(), event_kept.end(), false);
    std::fill(object_kept.begin(), object_kept.end(), false);
  }
  std::unordered_set<std::string> kept_event_ids, kept_object_ids;
  for (std::size_t i = 0; i < events.size(); ++i) {
    if (!event_kept[i]) continue;
    if (*event_frame_id[i] != events[i].id)
      raise("OCEL JSON event " + events[i].id + " vmap entry ocel:eid " + repr(*events[i].frame_id) +
            ": pm4py puts it in the events frame next to the row it names, which a native OCEL cannot hold");
    kept_event_ids.insert(events[i].id);
  }
  for (std::size_t i = 0; i < objects.size(); ++i) {
    if (!object_kept[i]) continue;
    if (*object_frame_id[i] != objects[i].id)
      raise("OCEL JSON object " + objects[i].id + " ovmap entry ocel:oid " + repr(*objects[i].frame_id) +
            ": pm4py puts it in the objects frame next to the row it names, which a native OCEL cannot hold");
    kept_object_ids.insert(objects[i].id);
  }

  // The kept rows, in file order.
  for (std::size_t i = 0; i < objects.size(); ++i) {
    if (!object_kept[i]) continue;
    std::string bad;
    auto attributes = object_rows.attributes(i, bad);
    if (!bad.empty()) raise("OCEL JSON object " + objects[i].id + ": " + bad + ", which a native OCEL cannot hold");
    log.objects.push_back({objects[i].id, *object_type[i], std::move(attributes)});
    log.object_type_attributes.try_emplace(*object_type[i]);
  }
  for (std::size_t i = 0; i < events.size(); ++i) {
    if (!event_kept[i]) continue;
    auto& raw = events[i];
    if (raw.frame_time == nullptr && text_times)
      raise("OCEL JSON event " + raw.id + ": another event's vmap entry ocel:timestamp puts a text in the "
            "events frame's time column, which pm4py then keeps as Python objects; a native OCEL cannot hold that");
    if (raw.frame_time != nullptr)
      raise("OCEL JSON event " + raw.id + " vmap entry ocel:timestamp: pm4py puts the raw value " +
            repr(*raw.frame_time) + " in the events frame and keeps the parsed time in the relations "
            "frame, which a native OCEL cannot hold");
    std::string bad;
    auto attributes = event_rows.attributes(i, bad);
    if (!bad.empty()) raise("OCEL JSON event " + raw.id + ": " + bad + ", which a native OCEL cannot hold");
    log.events.push_back({raw.id, *event_activity[i], std::move(raw.time), std::move(attributes), raw.raw_time});
    log.event_type_attributes.try_emplace(*event_activity[i]);
  }
  // Round EX: the relations and O2O frames type their qualifier columns
  // from every row they are built from, the dropped ones too (an omap entry
  // without a typedOmap qualifier is missing there; see frame_qualifier); a
  // transport's typed qualifiers keep their own kinds.
  Column relation_qualifiers, link_qualifiers;
  for (const auto& relation : relations) relation_qualifiers.observe(relation.qualifier);
  for (const auto& link : links) link_qualifiers.observe(link.qualifier);
  const auto qualifier_of = [&](const Json* value, const Column& column,
                                const std::string& what) -> std::pair<std::string, OcelQualifierKind> {
    if (typed_qualifiers && value != nullptr && !value->is_null()) {
      if (const auto typed = typed_transport_qualifier(*value)) return *typed;
      if (!value->is_string())
        raise(what + ": qualifier " + repr(*value) + " is no str, which a native OCEL cannot hold");
      return {value->string(), OcelQualifierKind::kStr};
    }
    std::string refusal;
    auto result = frame_qualifier(value, column.kind(), refusal);
    if (!refusal.empty()) raise(what + ": qualifier " + refusal + ", which a native OCEL cannot hold");
    return result;
  };
  for (std::size_t r = 0; r < relations.size(); ++r) {
    const auto& relation = relations[r];
    const auto& event = events[relation.event];
    const auto& object = objects[relation.object];
    if (!relation_kept[r] || !kept_event_ids.count(event.id) || !kept_object_ids.count(object.id)) continue;
    if (*relation_activity[relation.event] != *event_activity[relation.event])
      raise("OCEL JSON event " + event.id + ": pm4py reads its activity as '" + *event_activity[relation.event] +
            "' in the events frame and '" + *relation_activity[relation.event] +
            "' in the relations frame (the columns' dtypes differ), which a native OCEL cannot hold");
    if (*relation_type[relation.object] != *object_type[relation.object])
      raise("OCEL JSON object " + object.id + ": pm4py reads its type as '" + *object_type[relation.object] +
            "' in the objects frame and '" + *relation_type[relation.object] +
            "' in the relations frame (the columns' dtypes differ), which a native OCEL cannot hold");
    auto [qualifier, qualifier_kind] =
        qualifier_of(relation.qualifier, relation_qualifiers, "OCEL JSON relation " + event.id + " - " + object.id);
    log.relations.push_back({event.id, object.id, std::move(qualifier), qualifier_kind});
  }

  // Round EY: the columns keep their dtypes when rows go (a transport's
  // come from its marker, see Ocel::relation_qualifier_dtype).
  if (!typed_qualifiers) {
    log.relation_qualifier_dtype = frame_qualifier_dtype(relation_qualifiers.kind());
    log.o2o_qualifier_dtype = filled_qualifier_dtype(
        link_qualifiers.kind(), std::any_of(links.begin(), links.end(), [](const auto& link) {
          return !link.source.empty() && (link.qualifier == nullptr || missing_value(*link.qualifier));
        }));
  }
  // Object links: the target column reads as str (an int target 1 names
  // object "1"); a link to an object the frames do not keep is dropped.
  listing.o2o = !links.empty();
  Column targets;
  for (const auto& link : links) targets.observe(link.target);
  for (const auto& link : links) {
    const auto target = column_str(*link.target, targets.kind());
    if (!target || !kept_object_ids.count(link.source) || !kept_object_ids.count(*target)) continue;
    auto [qualifier, qualifier_kind] =
        qualifier_of(link.qualifier, link_qualifiers, "OCEL JSON object link " + link.source + " - " + *target);
    log.o2o.push_back({link.source, *target, std::move(qualifier), qualifier_kind});
  }
  for (auto& change : changes) {
    if (!object_kept[change.object]) continue;
    if (!change.refusal.empty()) raise(change.refusal);
    // The change takes the objects frame's type cell before it reads as str.
    if (const auto* type = objects[change.object].frame_type; !type->is_string())
      raise("OCEL JSON object change of " + objects[change.object].id + ": pm4py gives it the object type " +
            repr(*type) + " as the file has it (no str), which a native OCEL cannot hold");
    log.object_changes.push_back({objects[change.object].id, *object_type[change.object], std::move(change.time),
                                  std::move(change.field), std::move(change.value), change.raw_time,
                                  std::move(change.cells), change.text});
  }

  // Native extensions the reference ignores: event links (an entry native
  // cannot read is skipped).
  if (const auto* raw_e2e = optional(root, "ocel:e2e"); raw_e2e && raw_e2e->is_array()) {
    for (const auto& raw : raw_e2e->array()) {
      if (!raw.is_object()) continue;
      const auto* source = optional(raw.object(), "ocel:eid");
      const auto* target = optional(raw.object(), "ocel:eid_2");
      const auto* qualifier = optional(raw.object(), "ocel:qualifier");
      if (source == nullptr || target == nullptr || !source->is_string() || !target->is_string() ||
          (qualifier != nullptr && !qualifier->is_string()) || !kept_event_ids.count(source->string()) ||
          !kept_event_ids.count(target->string()))
        continue;
      log.e2e.push_back({source->string(), target->string(), qualifier == nullptr ? std::string{} : qualifier->string()});
    }
  }
  // Round EO: read_ocel_json builds its events and objects frames over every
  // entry of the file and drops rows afterwards (observed black-box), so the
  // frames keep the dropped rows' columns, in the file's order, and their
  // values' kinds: the frame hints (OcelFrameHint), as the other readers
  // record them. A transport brings its own.
  if (!keep_unrelated && optional(root, "minera:frameHints") == nullptr) {
    std::vector<ocel_frame::HintRow> extra_events, extra_objects;
    for (std::size_t i = 0; i < events.size(); ++i) {
      if (event_kept[i]) continue;
      std::string bad;
      extra_events.push_back({event_activity[i].value_or(std::string{}), event_rows.attributes(i, bad)});
    }
    for (std::size_t i = 0; i < objects.size(); ++i) {
      if (object_kept[i]) continue;
      std::string bad;
      extra_objects.push_back({object_type[i].value_or(std::string{}), object_rows.attributes(i, bad)});
    }
    ocel_frame::hint_extra_rows(log, extra_events, extra_objects, {});
    if (!extra_events.empty()) log.event_frame_hint.columns = event_rows.names;
    if (!extra_objects.empty()) log.object_frame_hint.columns = object_rows.names;
  }
  return log;
}

// Round OK: the events and objects of a large OCEL 1.0 JSON file, each read as soon as its text is, on several
// threads, as StandardListed does it for OCEL 2.0. Only what every tool writes is taken: texts for ids, types,
// activities and times, plain values under names that are no columns of the reference's frames. Anything else, any
// fault, and a document with one of the marks parse_classic_reference reads the rows by, is read there.
struct NotPlainClassic : std::runtime_error {
  using std::runtime_error::runtime_error;
};
// The columns of a frame's attributes by name, in the order they appear, and how many rows hold each.
struct ClassicColumns {
  struct Named {
    std::string name;
    classic_json::Column column;
    std::size_t held = 0;
  };
  std::vector<Named> all;
  std::unordered_map<std::string, std::size_t> places;

  // `expected` is where the name most likely stands.
  std::size_t place(const std::string& name, std::size_t expected) {
    if (expected < all.size() && all[expected].name == name) return expected;
    const auto [found, added] = places.try_emplace(name, all.size());
    if (added) all.push_back({name, {}, 0});
    return found->second;
  }
  void join(const ClassicColumns& part) {
    for (const auto& other : part.all) {
      auto& own = all[place(other.name, 0)];
      own.column.join(other.column);
      own.held += other.held;
    }
  }
  // The names whose integers the frame holds as floats, once every row is counted.
  [[nodiscard]] std::unordered_set<std::string_view> floats(std::size_t rows) {
    std::unordered_set<std::string_view> names;
    for (auto& [name, column, held] : all) {
      if (held < rows) column.missing = true;
      if (column.integer && column.kind() == classic_json::Column::Kind::kFloat) names.insert(name);
    }
    return names;
  }
  // An entry's vmap or ovmap.
  void read(const Json& map, std::initializer_list<std::string_view> reserved, std::vector<OcelAttribute>& out) {
    if (!map.is_object()) throw NotPlainClassic("attributes");
    out.reserve(map.entries().size());
    std::size_t expected = 0;
    for (const auto& [key, raw] : map.entries()) {
      if (std::find(reserved.begin(), reserved.end(), key) != reserved.end()) throw NotPlainClassic("a frame column");
      auto cell = classic_json::cell_value(raw);
      if (!cell.unrepresentable.empty()) throw NotPlainClassic("a value");
      const auto at = place(key, expected);
      expected = at + 1;
      all[at].column.observe(&raw);
      ++all[at].held;
      out.push_back({key, std::move(cell.value)});
    }
  }
};
const std::string& plain_classic_text(const Json& entry, const char* key, bool may_be_empty = false) {
  const auto& value = classic_json::getitem(entry, key);
  if (!value.is_string() || (value.string().empty() && !may_be_empty)) throw NotPlainClassic(key);
  return value.string();
}
struct ClassicEvents {
  std::vector<OcelEvent> events;
  std::vector<OcelRelation> relations;  // one for each object an event names, where it is first named
  std::vector<std::size_t> last;        // where each event's relations end
  ClassicColumns columns;

  void take(std::string&& id, Json&& raw) {
    constexpr std::size_t kComparedInPlace = 16;
    if (id.empty()) throw NotPlainClassic("id");
    OcelEvent event;
    event.activity = plain_classic_text(raw, "ocel:activity");
    event.timestamp = plain_classic_text(raw, "ocel:timestamp");
    (void)iso_wall_microseconds(event.timestamp);
    columns.read(classic_json::getitem(raw, "ocel:vmap"), {"ocel:eid", "ocel:activity", "ocel:timestamp"},
                 event.attributes);
    const auto& omap = classic_json::getitem(raw, "ocel:omap");
    if (!omap.is_array()) throw NotPlainClassic("omap");
    const auto first = relations.size();
    std::unordered_map<std::string_view, std::size_t> places;  // of an event of many objects, by their texts in `omap`
    const bool many = omap.array().size() > kComparedInPlace;
    const auto place_of = [&](const std::string& object, std::size_t expected) {
      if (many) {
        const auto found = places.find(object);
        return found == places.end() ? relations.size() : found->second;
      }
      if (expected < relations.size() && relations[expected].object_id == object) return expected;
      auto at = first;
      while (at < relations.size() && relations[at].object_id != object) ++at;
      return at;
    };
    for (const auto& item : omap.array()) {
      if (!item.is_string()) throw NotPlainClassic("object id");
      if (place_of(item.string(), relations.size()) != relations.size()) continue;
      if (many) places.emplace(item.string(), relations.size());
      relations.push_back({id, item.string(), {}});
    }
    if (const auto* typed = optional(raw.object(), "ocel:typedOmap")) {
      if (!typed->is_array()) throw NotPlainClassic("typedOmap");
      auto expected = first;
      for (const auto& entry : typed->array()) {
        if (!entry.is_object()) throw NotPlainClassic("typedOmap");
        const auto at = place_of(plain_classic_text(entry, "ocel:oid", true), expected);
        const auto& qualifier = plain_classic_text(entry, "ocel:qualifier", true);
        if (at == relations.size()) continue;
        relations[at].qualifier = qualifier;
        expected = at + 1;
      }
    }
    last.push_back(relations.size());
    event.id = std::move(id);
    events.push_back(std::move(event));
  }
};
struct ClassicObjects {
  std::vector<OcelObject> objects;
  std::vector<OcelO2oRelation> links;
  ClassicColumns columns;

  void take(std::string&& id, Json&& raw) {
    if (id.empty()) throw NotPlainClassic("id");
    OcelObject object;
    object.type = plain_classic_text(raw, "ocel:type");
    columns.read(classic_json::getitem(raw, "ocel:ovmap"), {"ocel:oid", "ocel:type"}, object.attributes);
    if (const auto* o2o = optional(raw.object(), "ocel:o2o")) {
      if (!o2o->is_array()) throw NotPlainClassic("o2o");
      for (const auto& entry : o2o->array())
        links.push_back({id, plain_classic_text(entry, "ocel:oid", true),
                         plain_classic_text(entry, "ocel:qualifier", true)});
    }
    object.id = std::move(id);
    objects.push_back(std::move(object));
  }
};
struct ClassicListed {
  std::vector<ClassicEvents> events;
  std::vector<ClassicObjects> objects;

  [[nodiscard]] bool any() const { return !events.empty() || !objects.empty(); }

  bool take(const std::string& key, const Json::Object& before, Parser& parser) {
    if (before.count(key)) return false;
    const auto read = [&](auto& parts) {
      using Rows = typename std::remove_reference_t<decltype(parts)>::value_type;
      return parser.template elements_in_parts<true>([] { return Rows{}; },
                                                     [&](Rows& part) { parts.push_back(std::move(part)); });
    };
    return key == "ocel:events" ? read(events) : key == "ocel:objects" ? read(objects) : false;
  }

  // The log, given the rest of the document and its keys; none when it is to be read whole.
  std::optional<Ocel> read(const Json& root_json, const std::vector<std::string>& keys, ClassicListing& listing) {
    if (!root_json.is_object()) return std::nullopt;
    const auto& root = root_json.object();
    if (std::count(keys.begin(), keys.end(), "ocel:events") != 1 ||
        std::count(keys.begin(), keys.end(), "ocel:objects") != 1)
      return std::nullopt;
    for (const auto* key : {"events", "objects", "ocel:e2e", "minera:literalNames", "minera:repeatedRelations",
                            "minera:unreadableEventTimes", "minera:unreadableChangeTimes", "minera:typedQualifiers",
                            "minera:textChanges", "minera:frameHints"})
      if (root.count(key)) return std::nullopt;
    try {
      // A list too short for parts stands in the document.
      const auto from_document = [&](auto& parts, const char* key) {
        if (!parts.empty()) return;
        const auto& list = required(root, key);
        if (!list.is_object()) throw NotPlainClassic(key);
        auto& rows = parts.emplace_back();
        for (const auto& [id, raw] : list.entries()) rows.take(std::string(id), std::move(const_cast<Json&>(raw)));
      };
      from_document(events, "ocel:events");
      from_document(objects, "ocel:objects");
      return joined(root_json, listing);
    } catch (const std::exception&) {
      return std::nullopt;  // the other way tells what is wrong
    }
  }

 private:
  Ocel joined(const Json& root_json, ClassicListing& listing) {
    const auto& root = root_json.object();
    const auto* mark = optional(root, "minera:keepUnrelated");
    const bool keep_unrelated = mark != nullptr && mark->is_bool() && std::get<bool>(mark->value);
    Ocel log;
    parse_classic_type_catalog(optional(root, "ocel:objectTypes"), log.object_type_attributes, "ocel:objectTypes");
    parse_classic_type_catalog(optional(root, "ocel:eventTypes"), log.event_type_attributes, "ocel:eventTypes");
    ClassicColumns event_columns, object_columns;
    std::size_t event_count = 0, object_count = 0;
    for (const auto& part : events) event_columns.join(part.columns), event_count += part.events.size();
    for (const auto& part : objects) object_columns.join(part.columns), object_count += part.objects.size();
    const auto event_floats = event_columns.floats(event_count), object_floats = object_columns.floats(object_count);
    const auto as_floats = [](const std::unordered_set<std::string_view>& floats, std::vector<OcelAttribute>& attributes) {
      if (floats.empty()) return;
      for (auto& attribute : attributes)
        if (const auto* integer = std::get_if<std::int64_t>(&attribute.value); integer && floats.count(attribute.key))
          attribute.value = static_cast<double>(*integer);
    };

    // An id listed twice is one entry of the reference's dict.
    ocel_ids::PlaceTable event_places(event_count), object_places(object_count);
    detail::in_parallel_tasks(2, event_count + object_count, 100'000, [&](std::size_t i) {
      if (i == 0)
        for (const auto& part : events)
          for (const auto& event : part.events) event_places.add(event.id);
      else
        for (const auto& part : objects)
          for (const auto& object : part.objects) object_places.add(object.id);
    });
    if (event_places.size() != event_count || object_places.size() != object_count) throw NotPlainClassic("a repeated id");

    // A relation to an object the file does not list goes, then the events and objects without one.
    std::vector<std::vector<std::uint32_t>> named(events.size());
    detail::in_parallel_tasks(events.size(), event_count, 5'000, [&](std::size_t p) {
      named[p].reserve(events[p].relations.size());
      for (const auto& relation : events[p].relations) named[p].push_back(object_places.find(relation.object_id));
    });
    std::vector<char> object_kept(object_count, keep_unrelated ? 1 : 0);
    std::vector<std::vector<char>> event_kept(events.size());
    std::vector<std::size_t> first_event(events.size() + 1), first_relation(events.size() + 1);
    for (std::size_t p = 0; p < events.size(); ++p) {
      std::size_t at = 0, kept_events = 0, kept_relations = 0;
      event_kept[p].reserve(events[p].events.size());
      for (const auto last : events[p].last) {
        bool kept = keep_unrelated;
        for (; at < last; ++at) {
          if (named[p][at] == ocel_ids::kNoPlace) continue;
          object_kept[named[p][at]] = 1;
          kept = true;
          ++kept_relations;
        }
        event_kept[p].push_back(kept);
        kept_events += kept;
      }
      first_event[p + 1] = first_event[p] + kept_events;
      first_relation[p + 1] = first_relation[p] + kept_relations;
    }
    if (first_relation.back() == 0) throw NotPlainClassic("no relation");
    listing.objects = listing.relations = true;
    for (const auto& part : objects) listing.o2o = listing.o2o || !part.links.empty();

    read_classic_scopes(root_json, log);
    auto changes = read_classic_changes(
        root, false,
        [&](const std::string& id) {
          const auto place = object_places.find(id);
          return place == ocel_ids::kNoPlace ? std::optional<std::size_t>{} : std::optional<std::size_t>{place};
        },
        false, false);
    std::unordered_map<std::size_t, std::pair<std::string, std::string>> changed_objects;  // id and type
    for (const auto& change : changes) {
      if (!object_kept[change.object]) continue;
      if (!change.refusal.empty()) throw NotPlainClassic("a change");
      changed_objects.try_emplace(change.object);
    }
    for (const auto& part : objects)
      for (const auto& link : part.links) {
        const auto target = object_places.find(link.target_id);
        if (object_kept[object_places.find(link.source_id)] && target != ocel_ids::kNoPlace && object_kept[target])
          log.o2o.push_back(link);
      }

    // The kept rows, in file order; the others stay in the frames' columns (see parse_classic_reference).
    std::vector<ocel_frame::HintRow> extra_events, extra_objects;
    log.events.resize(first_event.back());
    log.relations.resize(first_relation.back());
    detail::in_parallel_tasks(events.size(), event_count, 5'000, [&](std::size_t p) {
      auto to = first_event[p], relation = first_relation[p];
      for (std::size_t i = 0; i < events[p].events.size(); ++i) {
        as_floats(event_floats, events[p].events[i].attributes);
        if (event_kept[p][i]) log.events[to++] = std::move(events[p].events[i]);
      }
      for (std::size_t i = 0; i < named[p].size(); ++i)
        if (named[p][i] != ocel_ids::kNoPlace) log.relations[relation++] = std::move(events[p].relations[i]);
      events[p].relations = std::vector<OcelRelation>();
    });
    for (const auto& event : log.events) log.event_type_attributes.try_emplace(event.activity);
    for (std::size_t p = 0; p < events.size(); ++p)
      for (std::size_t i = 0; i < events[p].events.size(); ++i)
        if (!event_kept[p][i]) extra_events.push_back({events[p].events[i].activity, std::move(events[p].events[i].attributes)});
    log.objects.reserve(static_cast<std::size_t>(std::count(object_kept.begin(), object_kept.end(), 1)));
    std::size_t place = 0;
    for (auto& part : objects)
      for (auto& object : part.objects) {
        as_floats(object_floats, object.attributes);
        if (!object_kept[place++]) {
          extra_objects.push_back({object.type, std::move(object.attributes)});
          continue;
        }
        log.object_type_attributes.try_emplace(object.type);
        if (const auto changed = changed_objects.find(place - 1); changed != changed_objects.end())
          changed->second = {object.id, object.type};
        log.objects.push_back(std::move(object));
      }
    for (auto& change : changes) {
      if (!object_kept[change.object]) continue;
      const auto& [id, type] = changed_objects.at(change.object);
      log.object_changes.push_back({id, type, std::move(change.time), std::move(change.field), std::move(change.value),
                                    change.raw_time, std::move(change.cells), change.text});
    }
    log.relation_qualifier_dtype = OcelQualifierKind::kStr;
    log.o2o_qualifier_dtype = OcelQualifierKind::kStr;
    if (!keep_unrelated) {
      ocel_frame::hint_extra_rows(log, extra_events, extra_objects, {});
      const auto names = [](const ClassicColumns& columns) {
        std::vector<std::string> result;
        for (const auto& column : columns.all) result.push_back(column.name);
        return result;
      };
      if (!extra_events.empty()) log.event_frame_hint.columns = names(event_columns);
      if (!extra_objects.empty()) log.object_frame_hint.columns = names(object_columns);
    }
    return log;
  }
};

// The former classic reading, kept for exact filter inputs (literal names).
Ocel parse_classic(const Json::Object& root, bool literal_names, bool repeated_relations = false) {
  Ocel log; std::unordered_set<std::string> object_ids, event_ids; std::unordered_map<std::string, std::string> types;
  const bool text_changes = transport_text_changes(root);
  // Round EW: int and float qualifiers of a transport (see serialize_ocel_json).
  const auto* typed_marker = optional(root, "minera:typedQualifiers");
  const bool typed_qualifiers = typed_marker != nullptr && typed_marker->is_bool() && std::get<bool>(typed_marker->value);
  const auto qualifier_of = [&](const Json* value) -> std::pair<std::string, OcelQualifierKind> {
    if (value == nullptr) return {std::string(), OcelQualifierKind::kStr};
    if (typed_qualifiers)
      if (const auto typed = classic_json::typed_transport_qualifier(*value)) return *typed;
    return {str(*value, "ocel:qualifier"), OcelQualifierKind::kStr};
  };
  parse_classic_type_catalog(optional(root, "ocel:objectTypes"),
                             log.object_type_attributes, "ocel:objectTypes");
  parse_classic_type_catalog(optional(root, "ocel:eventTypes"),
                             log.event_type_attributes, "ocel:eventTypes");
  // Objects and events are read in document order; the stable timestamp
  // sort then keeps that order among equal instants.
  const auto& objects_json = required(root, "ocel:objects");
  for (const auto& [id, raw] : obj(objects_json, "ocel:objects").entries()) {
    if (!object_ids.insert(id).second) throw std::invalid_argument("duplicate object id");
    const auto& x = obj(raw, "object"); OcelObject o{id, str(required(x, "ocel:type"), "ocel:type"), {}}; attrs(optional(x, "ocel:ovmap"), o.attributes, "ocel:ovmap", {"ocel:type", "ocel:oid"}); log.objects.push_back(std::move(o)); log.object_type_attributes.try_emplace(log.objects.back().type); types.emplace(id, log.objects.back().type);
    if (const auto* rs = optional(x, "ocel:o2o")) { if (!rs->is_array()) throw std::invalid_argument("ocel:o2o must be array"); for (const auto& r : rs->array()) { const auto& rr = obj(r, "ocel:o2o"); const auto [qualifier, kind] = qualifier_of(optional(rr, "ocel:qualifier")); log.o2o.push_back({id, str(required(rr, "ocel:oid"), "ocel:oid"), qualifier, kind}); } }
  }
  const auto& events_json = required(root, "ocel:events");
  for (const auto& [id, raw] : obj(events_json, "ocel:events").entries()) {
    if (!event_ids.insert(id).second) throw std::invalid_argument("duplicate event id");
    const auto& x = obj(raw, "event"); OcelEvent e{id, str(required(x, "ocel:activity"), "ocel:activity"), str(required(x, "ocel:timestamp"), "ocel:timestamp"), {}}; attrs(optional(x, "ocel:vmap"), e.attributes, "ocel:vmap", {"ocel:activity", "ocel:eid", "ocel:timestamp"}); log.events.push_back(std::move(e)); log.event_type_attributes.try_emplace(log.events.back().activity);
    const auto* omap = optional(x, "ocel:omap"); if (!omap || !omap->is_array()) throw std::invalid_argument("ocel:omap must be array");
    std::unordered_set<std::string> seen;
    std::map<std::string,std::vector<std::size_t>> occurrences;
    for (const auto& oidj : omap->array()) {
      const auto oid = str(oidj, "ocel:omap");
      // The reference reader drops a relation to an object the document does
      // not list (observed black-box, as for every OCEL 2.0 reader); the
      // event goes too when it keeps no relation.
      if (!types.count(oid)) continue;
      const bool first=seen.insert(oid).second;
      if(literal_names || repeated_relations || first){occurrences[oid].push_back(log.relations.size());log.relations.push_back({id,oid,""});}
    }
    if (const auto* typed = optional(x, "ocel:typedOmap")) {
      if (!typed->is_array()) throw std::invalid_argument("ocel:typedOmap must be array");
      std::map<std::string,std::size_t> assigned;
      for (const auto& r : typed->array()) {
        const auto& rr=obj(r,"ocel:typedOmap");
        const auto oid=str(required(rr,"ocel:oid"),"ocel:oid");
        // A qualifier only qualifies a relation the omap lists; one for any
        // other object is ignored, as the reference reader ignores it.
        if(!seen.count(oid))continue;
        const auto [qualifier, kind] = qualifier_of(optional(rr, "ocel:qualifier"));
        if(literal_names || repeated_relations){
          const auto index=assigned[oid]++;
          if(index<occurrences[oid].size()){log.relations[occurrences[oid][index]].qualifier=qualifier;log.relations[occurrences[oid][index]].qualifier_kind=kind;}
          else log.relations.push_back({id,oid,qualifier,kind});
        }else{
          // Event ids are unique, so this event's relations to oid are the
          // ones its omap just added (one each without literal names).
          for(const auto index:occurrences[oid]){log.relations[index].qualifier=qualifier;log.relations[index].qualifier_kind=kind;}
        }
      }
    }
  }
  if (const auto* raw_e2e = optional(root, "ocel:e2e")) {
    if (!raw_e2e->is_array())
      throw std::invalid_argument("ocel:e2e must be array");
    for (const auto& raw : raw_e2e->array()) {
      const auto& relation = obj(raw, "ocel:e2e");
      const auto* source = optional(relation, "ocel:eid");
      const auto* target = optional(relation, "ocel:eid_2");
      if (source == nullptr || target == nullptr)
        throw std::invalid_argument("ocel:e2e requires source and target event ids");
      const auto source_id = str(*source, "ocel:eid");
      const auto target_id = str(*target, "ocel:eid_2");
      if (!event_ids.count(source_id) || !event_ids.count(target_id))
        throw std::invalid_argument("ocel:e2e references unknown event");
      const auto* qualifier = optional(relation, "ocel:qualifier");
      log.e2e.push_back({source_id, target_id,
                         qualifier == nullptr ? std::string{} : str(*qualifier, "ocel:qualifier")});
    }
  }
  // A change has its object's type, as the reference reader gives it
  // whatever the change's own "ocel:type" says (observed black-box).
  if (const auto* ch = optional(root, "ocel:objectChanges")) { if (!ch->is_array()) throw std::invalid_argument("ocel:objectChanges must be array"); for (const auto& r : ch->array()) { const auto& rr = obj(r, "ocel:objectChanges"); OcelObjectChange c; c.object_id = str(required(rr, "ocel:oid"), "ocel:oid"); if (!types.count(c.object_id)) continue; /* the reference drops it */ if (const auto* type = optional(rr, "ocel:type")) (void)str(*type, "ocel:type"); c.object_type = types[c.object_id]; c.timestamp = str(required(rr, "ocel:timestamp"), "ocel:timestamp"); c.field = str(required(rr, "ocel:field"), "ocel:field"); c.value = scalar(required(rr, c.field), c.field);
      // Round FA: the entry's other non-null keys are the change row's other
      // cells (OcelObjectChange::cells, a transport of an OCEL 2.0 SQLite
      // import: its other fields' cells and "@@cumcount"), read as
      // parse_classic_reference reads them; an exact filter input kept only
      // the field's value, so its results and their downloads lost them.
      for (const auto& [key, cell_json] : r.entries()) {
        if (key == "ocel:oid" || key == "ocel:type" || key == "ocel:timestamp" || key == "ocel:field" ||
            key == c.field || key.starts_with("minera:"))
          continue;
        if (classic_json::missing_value(cell_json) || !cell_json.is_scalar()) continue;
        auto value = scalar(cell_json, key);
        if (std::holds_alternative<std::nullptr_t>(value)) continue;
        c.cells.push_back({key, std::move(value)});
      }
      if (text_changes) c.text = transport_change_text(rr);
      log.object_changes.push_back(std::move(c)); } }
  for (const auto& category : {"ocel:global-log", "ocel:global-event", "ocel:global-object"}) if (const auto* g = optional(root, category)) { for (const auto& [key, value] : obj(*g, category)) { if (value.is_scalar()) log.globals[std::string(category) + "." + key] = scalar(value, key); } }
  // read_ocel_json keeps the scopes as the file lists them, empty or not.
  log.global_event_scope = optional(root, "ocel:global-event") != nullptr;
  log.global_object_scope = optional(root, "ocel:global-object") != nullptr;
  // The reference readers drop an object link to an unlisted object.
  std::erase_if(log.o2o, [&](const OcelO2oRelation& r) { return !types.count(r.target_id); });
  return log;
}

// Leaves the last relation to each object marked, of those marked.
void keep_last_relations(std::span<const OcelRelation> relations, std::span<char> marked) {
  constexpr std::size_t kComparedInPlace = 16;
  if (relations.size() <= kComparedInPlace) {
    for (std::size_t i = 0; i < relations.size(); ++i)
      for (std::size_t later = i + 1; marked[i] && later < relations.size(); ++later)
        if (relations[later].object_id == relations[i].object_id) marked[i] = false;
    return;
  }
  std::unordered_set<std::string_view> seen;
  for (std::size_t i = relations.size(); i-- > 0;)
    if (marked[i]) marked[i] = seen.insert(relations[i].object_id).second;
}

// A qualifier taken out of a document of the caller's that is let go while it is read.
Json held_qualifier(const Json& value) { return std::exchange(const_cast<Json&>(value), Json{nullptr}); }

// What one entry of an OCEL 2.0 JSON file's "events" says.
struct StandardEvent {
  OcelEvent event;
  std::vector<OcelRelation> relations;
  // Round EX: each relation's qualifier as the file has it, typed after the walk (see parse_standard).
  std::vector<Json> qualifiers;
  // The Python type of an event time that is no str, raised when the times are read; empty for a text.
  std::string untexted_time;
};
StandardEvent read_standard_event(const Json& raw, const StandardAttributeTypes& types) {
  StandardEvent read;
  const auto& x = obj(raw, "events[]");
  const auto activity = str(standard_key(x, "type"), "type");
  const auto& raw_time = standard_key(x, "time");
  const bool texted_time = raw_time.is_string();
  OcelEvent event{{}, activity, texted_time ? raw_time.string() : std::string{}, {}};
  if (const auto* aa = optional(x, "attributes"); standard_truthy(aa)) {
    if (!aa->is_array())
      throw std::invalid_argument("event attributes must be array");
    for (const auto& ar : aa->array()) {
      const auto& a = obj(ar, "attributes[]");
      const auto name = str(standard_key(a, "name"), "name");
      event.attributes.push_back(
          {name, standard_scalar(
                     standard_key(a, "value"), "value",
                     standard_attribute_type(types, activity,
                                             name))});
    }
  }
  auto& relations = read.relations;
  auto& qualifiers = read.qualifiers;
  if (const auto* rels = optional(x, "relationships"); standard_truthy(rels)) {
    if (!rels->is_array())
      throw std::invalid_argument("event relationships must be array");
    relations.reserve(rels->array().size());
    qualifiers.reserve(rels->array().size());
    for (const auto& r : rels->array()) {
      const auto& y = obj(r, "relationship");
      auto oid = str(standard_key(y, "objectId"), "objectId");
      qualifiers.push_back(held_qualifier(standard_key(y, "qualifier")));
      relations.push_back({{}, std::move(oid), {}});
    }
  }
  event.id = str(standard_key(x, "id"), "id");
  for (auto& relation : relations) relation.event_id = event.id;
  if (!texted_time) read.untexted_time = python_json_type_name(raw_time);
  read.event = std::move(event);
  return read;
}

// What one entry of its "objects" says.
struct StandardObject {
  OcelObject object;
  std::vector<OcelO2oRelation> o2o;
  std::vector<Json> qualifiers;
  std::vector<OcelObjectChange> changes;
  // A change time of a JSON type other than str or null (refused after the walk).
  bool untexted_change_time = false;
};
StandardObject read_standard_object(const Json& raw, const StandardAttributeTypes& types, bool text_changes) {
  struct StandardAttribute {
    std::string name;
    OcelValue value;
    bool has_time = false;
    std::string time;
    bool text = false;  // round FA: a change's OcelObjectChange::text
  };
  StandardObject read;
  const auto& x = obj(raw, "objects[]");
  // An empty id or type is dropped with drop_empty_ocel_names.
  const auto type = str(standard_key(x, "type"), "type");
  OcelObject object{{}, type, {}};
  std::vector<std::pair<std::string, std::vector<StandardAttribute>>> grouped;
  if (const auto* aa = optional(x, "attributes"); standard_truthy(aa)) {
    if (!aa->is_array())
      throw std::invalid_argument("object attributes must be array");
    // Grouped by name in first-appearance order (the reference's frame
    // columns follow first appearance).
    std::unordered_map<std::string, std::size_t> group_index;
    for (const auto& ar : aa->array()) {
      const auto& a = obj(ar, "attributes[]");
      const auto& raw_value = standard_key(a, "value");
      // An empty name is a name: read_ocel2_json keeps that column.
      const auto name = str(standard_key(a, "name"), "name");
      StandardAttribute entry{name,
                              standard_scalar(
                                  raw_value, "value",
                                  standard_attribute_type(types,
                                                          type, name))};
      // Round EJ: read_ocel2_json takes no time for an attribute's first
      // entry (the static value), and reads a change's missing or null
      // time as NaT, kept here as the empty text (observed
      // black-box). A time of another JSON type stays refused (EI1:
      // values of the wrong JSON type), after the walk.
      if (const auto* time = optional(a, "time"); time != nullptr && !time->is_null()) {
        if (time->is_string()) {
          entry.has_time = true;
          entry.time = str(*time, "time");
        }
      } else {
        entry.has_time = true;
        entry.time.clear();
      }
      if (text_changes) entry.text = transport_change_text(a);
      const auto [slot, added] = group_index.try_emplace(name, grouped.size());
      if (added) grouped.emplace_back(name, std::vector<StandardAttribute>{});
      grouped[slot->second].second.push_back(std::move(entry));
    }
  }
  auto& o2o = read.o2o;
  auto& link_qualifiers = read.qualifiers;
  if (const auto* rr = optional(x, "relationships"); standard_truthy(rr)) {
    if (!rr->is_array())
      throw std::invalid_argument("object relationships must be array");
    for (const auto& r : rr->array()) {
      const auto& y = obj(r, "relationship");
      const auto target = str(standard_key(y, "objectId"), "objectId");
      link_qualifiers.push_back(held_qualifier(standard_key(y, "qualifier")));
      o2o.push_back({{}, target, {}});
    }
  }
  const auto id = str(standard_key(x, "id"), "id");
  object.id = id;
  for (auto& relation : o2o) relation.source_id = id;
  for (auto& [name, entries] : grouped) {
    if (entries.empty()) continue;
    object.attributes.push_back({name, entries.front().value});
    for (std::size_t i = 1; i < entries.size(); ++i) {
      if (!entries[i].has_time) {
        read.untexted_change_time = true;
        continue;
      }
      read.changes.push_back(
          {id, type, entries[i].time, name, entries[i].value, OcelRawTime::kNone, {}, entries[i].text});
    }
  }
  read.object = std::move(object);
  return read;
}

template <typename Row>
void append_rows(std::vector<Row>& rows, std::vector<Row>& more) {
  rows.insert(rows.end(), std::make_move_iterator(more.begin()), std::make_move_iterator(more.end()));
  more = std::vector<Row>();
}

// The relations of a list's events, or the links of its objects: one row after the other, and where each entry's end
// (round PV: a list for each of 600,000 events, and one for its qualifiers, took longer than what they hold).
template <typename Row>
struct NestedRows {
  std::vector<Row> rows;
  std::vector<Json> qualifiers;   // as the file has them, a row each
  std::vector<std::size_t> ends;  // by entry

  [[nodiscard]] std::size_t begin_of(std::size_t entry) const { return entry == 0 ? 0 : ends[entry - 1]; }
  void take(std::vector<Row>& own, std::vector<Json>& own_qualifiers) {
    append_rows(rows, own);
    append_rows(qualifiers, own_qualifiers);
    ends.push_back(rows.size());
  }
  // Only the rows of these entries, in this order.
  void keep(const std::vector<std::size_t>& entries) {
    NestedRows kept;
    for (const auto entry : entries) {
      for (auto i = begin_of(entry); i < ends[entry]; ++i) {
        kept.rows.push_back(std::move(rows[i]));
        kept.qualifiers.push_back(std::move(qualifiers[i]));
      }
      kept.ends.push_back(kept.rows.size());
    }
    *this = std::move(kept);
  }
};

// The rows of all parts' `column`, one part after the other.
template <typename Part, typename Column>
auto joined_rows(std::vector<Part>& parts, const Column& column) {
  std::remove_reference_t<decltype(column(parts.front()))> rows;
  std::size_t count = 0;
  for (auto& part : parts) count += column(part).size();
  rows.reserve(count);
  for (auto& part : parts) append_rows(rows, column(part));
  return rows;
}
template <typename Part, typename Nested>
auto joined_ends(std::vector<Part>& parts, const Nested& nested) {
  std::vector<std::size_t> ends;
  std::size_t before = 0;
  for (auto& part : parts) {
    for (const auto end : nested(part).ends) ends.push_back(before + end);
    before = ends.empty() ? 0 : ends.back();
  }
  return ends;
}

// Reads {"objectId": text, "qualifier": value}, ... up to the list's end as rows of `nested` (their owner's id is
// still to come); false where one is written otherwise.
template <typename Row, typename Target>
bool read_plain_relations(Parser& parser, NestedRows<Row>& nested, const Target& target) {
  if (!parser.opens('[')) return false;
  if (parser.passes(']')) return true;
  do {
    if (!parser.opens('{')) return false;
    Row row;
    Json qualifier;
    bool object = false, qualified = false;
    do {
      const auto key = parser.plain_key();
      if (key == "objectId" && !object) {
        if (!parser.text(target(row))) return false;
        object = true;
      } else if (key == "qualifier" && !qualified) {
        qualifier = parser.value_at(5);
        qualified = true;
      } else {
        return false;
      }
    } while (parser.passes(','));
    if (!object || !qualified || !parser.passes('}')) return false;
    nested.rows.push_back(std::move(row));
    nested.qualifiers.push_back(std::move(qualifier));
  } while (parser.passes(','));
  return parser.passes(']');
}

// The events, or the objects, of an OCEL 2.0 JSON file, in the order it lists them.
struct StandardEvents {
  const StandardAttributeTypes* types = nullptr;
  std::vector<OcelEvent> events;
  NestedRows<OcelRelation> relations;
  std::vector<std::string> untexted_times;
  std::size_t from_trees = 0;             // how many of them were read from a tree of their text
  std::vector<OcelAttribute> attributes;  // of the event being read

  void take(StandardEvent&& read) {
    events.push_back(std::move(read.event));
    relations.take(read.relations, read.qualifiers);
    untexted_times.push_back(std::move(read.untexted_time));
    ++from_trees;
  }
  void take(Json&& raw) { take(read_standard_event(raw, *types)); }
  // An event written as pm4py, Minera and most others write one, read right from its text.
  bool take_text(Parser& parser) {
    const auto rows = relations.rows.size();
    if (read_text(parser)) return true;
    relations.rows.erase(relations.rows.begin() + static_cast<std::ptrdiff_t>(rows), relations.rows.end());
    relations.qualifiers.erase(relations.qualifiers.begin() + static_cast<std::ptrdiff_t>(rows), relations.qualifiers.end());
    return false;
  }
  // The events of all parts, in order: each kind of row on a thread of its own.
  static StandardEvents joined(std::vector<StandardEvents>& parts) {
    StandardEvents all;
    detail::in_parallel_tasks(4, 4, 1, [&](std::size_t i) {
      if (i == 0) all.relations.rows = joined_rows(parts, [](StandardEvents& part) -> auto& { return part.relations.rows; });
      else if (i == 1) all.events = joined_rows(parts, [](StandardEvents& part) -> auto& { return part.events; });
      else if (i == 2) all.relations.qualifiers = joined_rows(parts, [](StandardEvents& part) -> auto& { return part.relations.qualifiers; });
      else all.untexted_times = joined_rows(parts, [](StandardEvents& part) -> auto& { return part.untexted_times; });
    });
    all.relations.ends = joined_ends(parts, [](StandardEvents& part) -> auto& { return part.relations; });
    for (const auto& part : parts) all.from_trees += part.from_trees;
    return all;
  }

 private:
  bool read_text(Parser& parser) {
    if (!parser.deep_enough(6) || !parser.opens('{')) return false;
    OcelEvent event;
    bool id = false, type = false, time = false, valued = false, related = false;
    const auto first = relations.rows.size();
    attributes.clear();
    do {
      const auto key = parser.plain_key();
      if (key == "id" && !id) id = parser.text(event.id);
      else if (key == "type" && !type) type = parser.text(event.activity);
      else if (key == "time" && !time) time = parser.text(event.timestamp);
      else if (key == "attributes" && type && !valued) valued = read_attributes(parser, event.activity);
      else if (key == "relationships" && !related)
        related = read_plain_relations(parser, relations, [](OcelRelation& row) -> std::string& { return row.object_id; });
      else return false;
      if (!(key == "id" ? id : key == "type" ? type : key == "time" ? time : key == "attributes" ? valued : related))
        return false;
    } while (parser.passes(','));
    if (!id || !type || !time || !parser.passes('}')) return false;
    for (auto i = first; i < relations.rows.size(); ++i) relations.rows[i].event_id = event.id;
    relations.ends.push_back(relations.rows.size());
    event.attributes.assign(std::make_move_iterator(attributes.begin()), std::make_move_iterator(attributes.end()));
    events.push_back(std::move(event));
    untexted_times.emplace_back();
    return true;
  }
  bool read_attributes(Parser& parser, const std::string& activity) {
    if (!parser.opens('[')) return false;
    if (parser.passes(']')) return true;
    do {
      if (!parser.opens('{')) return false;
      std::string name;
      Json value;
      bool named = false, valued = false;
      do {
        const auto key = parser.plain_key();
        if (key == "name" && !named) {
          if (!parser.text(name)) return false;
          named = true;
        } else if (key == "value" && !valued) {
          value = parser.value_at(5);
          valued = true;
        } else {
          return false;
        }
      } while (parser.passes(','));
      if (!named || !valued || !parser.passes('}') || !value.is_scalar()) return false;
      auto read = standard_scalar(value, "value", standard_attribute_type(*types, activity, name));
      attributes.push_back({std::move(name), std::move(read)});
    } while (parser.passes(','));
    return parser.passes(']');
  }
};
struct StandardObjects {
  const StandardAttributeTypes* types = nullptr;
  std::vector<OcelObject> objects;
  NestedRows<OcelO2oRelation> o2o;
  std::vector<OcelObjectChange> changes;
  bool untexted_change_time = false;
  std::size_t from_trees = 0;
  struct Attribute {
    std::string name, time;
    OcelValue value;
    std::size_t group = 0;  // the place of its name among the object's
  };
  std::vector<Attribute> attributes;  // of the object being read

  void take(StandardObject&& read) {
    objects.push_back(std::move(read.object));
    o2o.take(read.o2o, read.qualifiers);
    append_rows(changes, read.changes);
    untexted_change_time = untexted_change_time || read.untexted_change_time;
    ++from_trees;
  }
  void take(Json&& raw) { take(read_standard_object(raw, *types, false)); }
  bool take_text(Parser& parser) {
    const auto rows = o2o.rows.size();
    if (read_text(parser)) return true;
    o2o.rows.erase(o2o.rows.begin() + static_cast<std::ptrdiff_t>(rows), o2o.rows.end());
    o2o.qualifiers.erase(o2o.qualifiers.begin() + static_cast<std::ptrdiff_t>(rows), o2o.qualifiers.end());
    return false;
  }
  static StandardObjects joined(std::vector<StandardObjects>& parts) {
    StandardObjects all;
    detail::in_parallel_tasks(4, 4, 1, [&](std::size_t i) {
      if (i == 0) all.objects = joined_rows(parts, [](StandardObjects& part) -> auto& { return part.objects; });
      else if (i == 1) all.o2o.rows = joined_rows(parts, [](StandardObjects& part) -> auto& { return part.o2o.rows; });
      else if (i == 2) all.changes = joined_rows(parts, [](StandardObjects& part) -> auto& { return part.changes; });
      else all.o2o.qualifiers = joined_rows(parts, [](StandardObjects& part) -> auto& { return part.o2o.qualifiers; });
    });
    all.o2o.ends = joined_ends(parts, [](StandardObjects& part) -> auto& { return part.o2o; });
    for (const auto& part : parts) {
      all.untexted_change_time = all.untexted_change_time || part.untexted_change_time;
      all.from_trees += part.from_trees;
    }
    return all;
  }

 private:
  bool read_text(Parser& parser) {
    if (!parser.deep_enough(6) || !parser.opens('{')) return false;
    OcelObject object;
    bool id = false, type = false, valued = false, related = false;
    const auto first = o2o.rows.size();
    attributes.clear();
    do {
      const auto key = parser.plain_key();
      if (key == "id" && !id) id = parser.text(object.id);
      else if (key == "type" && !type) type = parser.text(object.type);
      else if (key == "attributes" && type && !valued) valued = read_attributes(parser, object.type);
      else if (key == "relationships" && !related)
        related = read_plain_relations(parser, o2o, [](OcelO2oRelation& row) -> std::string& { return row.target_id; });
      else return false;
      if (!(key == "id" ? id : key == "type" ? type : key == "attributes" ? valued : related)) return false;
    } while (parser.passes(','));
    if (!id || !type || !parser.passes('}')) return false;
    for (auto i = first; i < o2o.rows.size(); ++i) o2o.rows[i].source_id = object.id;
    o2o.ends.push_back(o2o.rows.size());
    // The first entry of each name is the object's value, the others its changes, name by name.
    std::size_t names = 0;
    for (std::size_t i = 0; i < attributes.size(); ++i) {
      auto& attribute = attributes[i];
      std::size_t same = 0;
      while (same < i && attributes[same].name != attribute.name) ++same;
      attribute.group = same < i ? attributes[same].group : names++;
    }
    object.attributes.reserve(names);
    if (names != attributes.size())
      std::stable_sort(attributes.begin(), attributes.end(),
                       [](const Attribute& a, const Attribute& b) { return a.group < b.group; });
    for (std::size_t i = 0; i < attributes.size(); ++i) {
      auto& attribute = attributes[i];
      if (i != 0 && attributes[i - 1].group == attribute.group)
        changes.push_back({object.id, object.type, std::move(attribute.time), std::move(attribute.name),
                           std::move(attribute.value), OcelRawTime::kNone, {}, false});
      else
        object.attributes.push_back({std::move(attribute.name), std::move(attribute.value)});
    }
    objects.push_back(std::move(object));
    return true;
  }
  bool read_attributes(Parser& parser, const std::string& owner) {
    // So many that finding the first of each name by comparing them all would take long.
    constexpr std::size_t kNamesCompared = 64;
    if (!parser.opens('[')) return false;
    if (parser.passes(']')) return true;
    do {
      if (attributes.size() == kNamesCompared || !parser.opens('{')) return false;
      Attribute attribute;
      Json value;
      bool named = false, valued = false, timed = false;
      do {
        const auto key = parser.plain_key();
        if (key == "name" && !named) {
          if (!parser.text(attribute.name)) return false;
          named = true;
        } else if (key == "time" && !timed) {
          if (!parser.text(attribute.time)) return false;
          timed = true;
        } else if (key == "value" && !valued) {
          value = parser.value_at(5);
          valued = true;
        } else {
          return false;
        }
      } while (parser.passes(','));
      if (!named || !valued || !timed || !parser.passes('}') || !value.is_scalar()) return false;
      attribute.value = standard_scalar(value, "value", standard_attribute_type(*types, owner, attribute.name));
      attributes.push_back(std::move(attribute));
    } while (parser.passes(','));
    return parser.passes(']');
  }
};

// Round OI: the events and objects of a large OCEL 2.0 JSON file, each read as soon as its text is, on several
// threads. The tree of the whole document took eight times the file's bytes, and most of the time went into making
// it and letting it go. A list is taken only once the types its values are read by are known, and only when all of
// it reads without a fault; otherwise it stays in the document, and what is wrong is named as always.
struct StandardListed {
  StandardAttributeTypes event_types, object_types;
  std::optional<StandardEvents> events;
  std::optional<StandardObjects> objects;

  bool take(const std::string& key, const Json::Object& before, Parser& parser) {
    if (key != "events" && key != "objects") return false;
    // A list named twice counts as the last one says; a mark on changes is read with them.
    if (before.count(key) || before.count("minera:textChanges")) return false;
    const bool of_events = key == "events";
    auto& types = of_events ? event_types : object_types;
    const auto* table = optional(before, of_events ? "eventTypes" : "objectTypes");
    if (!table) return false;
    try {
      types.clear();
      parse_standard_type_table(table, types, "types");
    } catch (const std::invalid_argument&) {
      return false;
    }
    const auto read = [&](auto rows, auto& listed) {
      using Rows = decltype(rows);
      std::vector<Rows> parts;
      if (!parser.elements_in_parts([&] { Rows part; part.types = &types; return part; },
                                    [&](Rows& part) { parts.push_back(std::move(part)); }))
        return false;
      listed = Rows::joined(parts);
      return true;
    };
    return of_events ? read(StandardEvents{}, events) : read(StandardObjects{}, objects);
  }
  // Whether the document says something after a list that the list would have been read by.
  [[nodiscard]] bool overtaken(const std::vector<std::string>& keys) const {
    if (!events && !objects) return false;
    std::set<std::string_view> seen;
    bool listed = false;
    for (const auto& key : keys) {
      if (key == "events" || key == "objects") listed = true;
      else if (key != "eventTypes" && key != "objectTypes" && key != "minera:textChanges") continue;
      else if (listed) return true;
      if (!seen.insert(key).second) return true;
    }
    return false;
  }
};

// Round EX: `typed_qualifiers` (a transport's "minera:typedQualifiers")
// keeps each qualifier's JSON kind; `repeated_relations` keeps every
// relation of an event to one object (the reader keeps the last one).
// `listed` holds the events and objects that were read with the document's text.
Ocel parse_standard(Json::Object& root, bool typed_qualifiers, bool repeated_relations, StandardListed& listed) {
  Ocel log;
  StandardAttributeTypes object_attribute_types;
  StandardAttributeTypes event_attribute_types;
  parse_standard_type_table(optional(root, "eventTypes"), event_attribute_types,
                            "eventTypes");
  parse_standard_type_table(optional(root, "objectTypes"), object_attribute_types,
                            "objectTypes");
  log.object_type_attributes = object_attribute_types;
  log.event_type_attributes = event_attribute_types;
  const bool text_changes = transport_text_changes(root);
  const auto& event_array = standard_key(root, "events");
  if (!event_array.is_array())
    throw std::invalid_argument("events must be array");
  // An id listed twice is one event, as the reference reader keeps it
  // (observed black-box): in the place of its first listing with everything
  // of its last one, relations included.
  // Round OH: events and objects are read on several threads, and what the
  // file's text became is let go one by one: it takes more memory than the log.
  const auto each_listed = [](const Json& array, const auto& read) {
    detail::in_parallel_parts(array.array().size(), 5'000, [&](std::size_t begin, std::size_t end) {
      for (auto index = begin; index < end; ++index) {
        auto& raw = const_cast<Json&>(array.array()[index]);  // of `root`, which is the caller's to change
        read(index, raw);
        raw.value = nullptr;
      }
    });
  };
  StandardEvents read_events;
  if (listed.events) {
    read_events = std::move(*listed.events);
  } else {
    std::vector<StandardEvent> read(event_array.array().size());
    each_listed(event_array, [&](std::size_t index, const Json& raw) {
      read[index] = read_standard_event(raw, event_attribute_types);
    });
    for (auto& event : read) read_events.take(std::move(event));
  }
  log.events = std::move(read_events.events);
  auto& event_relations = read_events.relations;
  auto& untexted_times = read_events.untexted_times;
  // Each id's place: that of its first listing among the first listings.
  // Moves the last listings there where an id repeats, and answers whether one did.
  const auto places_of = [](auto& rows, ocel_ids::PlaceTable& index, const auto& move_row) {
    std::vector<std::uint32_t> place(rows.size());
    for (std::size_t row = 0; row < rows.size(); ++row) place[row] = index.add(rows[row].id);
    if (index.size() == rows.size()) return;
    const auto distinct = index.size();
    std::vector<std::size_t> last(distinct);
    for (std::size_t row = 0; row < rows.size(); ++row) last[place[row]] = row;
    move_row(last);
    index = ocel_ids::PlaceTable(distinct);
    for (const auto& row : rows) index.add(row.id);
  };
  const auto rows_at = [](auto& rows, const std::vector<std::size_t>& taken) {
    std::remove_reference_t<decltype(rows)> result(taken.size());
    for (std::size_t i = 0; i < taken.size(); ++i) result[i] = std::move(rows[taken[i]]);
    rows = std::move(result);
  };
  ocel_ids::PlaceTable event_index(log.events.size());
  places_of(log.events, event_index, [&](const std::vector<std::size_t>& last) {
    rows_at(log.events, last);
    event_relations.keep(last);
    rows_at(untexted_times, last);
  });
  const auto& object_array = standard_key(root, "objects");
  if (!object_array.is_array())
    throw std::invalid_argument("objects must be array");
  // An id listed twice (under another type, say) is one object, as the
  // reference reader keeps it (observed black-box): in the place of its
  // first listing with the type, attribute values and object relationships
  // of its last one, while the attribute changes of every listing stay, in
  // document order, each read with its own listing's declared types and all
  // under the last type.
  StandardObjects read_objects;
  if (listed.objects) {
    read_objects = std::move(*listed.objects);
  } else {
    std::vector<StandardObject> read(object_array.array().size());
    each_listed(object_array, [&](std::size_t index, const Json& raw) {
      read[index] = read_standard_object(raw, object_attribute_types, text_changes);
    });
    for (auto& object : read) read_objects.take(std::move(object));
  }
  log.objects = std::move(read_objects.objects);
  log.object_changes = std::move(read_objects.changes);
  auto& object_o2o = read_objects.o2o;
  ocel_ids::PlaceTable object_index(log.objects.size());
  places_of(log.objects, object_index, [&](const std::vector<std::size_t>& last) {
    rows_at(log.objects, last);
    object_o2o.keep(last);
  });
  // Round EX: read_ocel2_json keeps a JSON number or bool qualifier, typed
  // by its frame (classic_json::frame_qualifier; observed black-box, probes
  // ex p/p1.py, p3.py..p5.py): the O2O frame is built from every link of
  // each object's last listing (dangling links, links of objects it then
  // drops), the relations frame from each event's last listing without its
  // relations to unlisted objects, one per object (the last); events and
  // objects it then drops (empty names) count too. A list, dict, integer
  // past 64 bits or infinite float is refused. A transport's typed
  // qualifiers keep their own kinds.
  const auto type_qualifiers = [&](auto& nested, const auto& counted, const classic_json::Column& column, const char* what) {
    detail::in_parallel_parts(nested.rows.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i) {
        if (!counted(i)) continue;
        auto& row = nested.rows[i];
        const Json* value = &nested.qualifiers[i];
        if (typed_qualifiers && !value->is_null()) {
          if (const auto typed = classic_json::typed_transport_qualifier(*value)) {
            std::tie(row.qualifier, row.qualifier_kind) = *typed;
            continue;
          }
          row.qualifier = str(*value, "qualifier");
          continue;
        }
        std::string refusal;
        std::tie(row.qualifier, row.qualifier_kind) = classic_json::frame_qualifier(value, column.kind(), refusal);
        if (!refusal.empty())
          throw std::invalid_argument(std::string("OCEL JSON ") + what + " qualifier " + refusal +
                                      ", which a native OCEL cannot hold");
      }
    });
  };
  for (auto& change : log.object_changes) change.object_type = log.objects[object_index.find(change.object_id)].type;
  for (const auto& object : log.objects) log.object_type_attributes.try_emplace(object.type);
  // The times are read after the walk, in event order: a time that is no
  // str raises there, a text fromisoformat cannot read before it raises too.
  if (std::any_of(untexted_times.begin(), untexted_times.end(), [](const std::string& type) { return !type.empty(); }))
    for (std::size_t e = 0; e < log.events.size(); ++e) {
      if (!untexted_times[e].empty())
        throw std::invalid_argument("'" + untexted_times[e] + "' object has no attribute 'endswith'");
      iso_wall_microseconds(log.events[e].timestamp);
    }
  if (read_objects.untexted_change_time) throw std::invalid_argument("OCEL field must be string: time");
  {
    classic_json::Column column;
    for (const auto& value : object_o2o.qualifiers) column.observe(&value);
    type_qualifiers(object_o2o, [](std::size_t) { return true; }, column, "object relationship");
    // Round EY: the column keeps its dtype when rows go (Ocel::o2o_qualifier_dtype).
    bool filled = false;
    for (std::size_t o = 0; o < log.objects.size(); ++o)
      if (!log.objects[o].id.empty())
        for (auto i = object_o2o.begin_of(o); i < object_o2o.ends[o]; ++i)
          filled = filled || classic_json::missing_value(object_o2o.qualifiers[i]);
    if (!typed_qualifiers) log.o2o_qualifier_dtype = classic_json::filled_qualifier_dtype(column.kind(), filled);
  }
  log.o2o = std::move(object_o2o.rows);
  // read_ocel2_json drops a relation to an unlisted object (and the event
  // when it keeps none), observed black-box.
  // Round EX: the relations frame's qualifier column (see the O2O frame
  // above); a relation the reader replaces by a later one to the same
  // object is no row of it.
  {
    auto& rows = event_relations.rows;
    std::vector<char> counted(rows.size(), 1);
    classic_json::Column column;
    std::mutex column_mutex;
    bool every = true;
    detail::in_parallel_parts(log.events.size(), 5'000, [&](std::size_t begin, std::size_t end) {
      classic_json::Column seen;
      bool all = true;
      for (std::size_t e = begin; e < end; ++e) {
        const auto first = event_relations.begin_of(e), last = event_relations.ends[e];
        std::size_t listed = 0;
        for (auto i = first; i < last; ++i) {
          if (!object_index.contains(rows[i].object_id)) counted[i] = false;
          else ++listed;
        }
        if (!repeated_relations && listed > 1)
          keep_last_relations(std::span(rows).subspan(first, last - first), std::span(counted).subspan(first, last - first));
        for (auto i = first; i < last; ++i) {
          if (counted[i]) seen.observe(&event_relations.qualifiers[i]);
          else all = false;
        }
      }
      const std::lock_guard<std::mutex> lock(column_mutex);
      column.join(seen);
      every = every && all;
    });
    // Each event's relations stand together, one per object unless the document says that it repeats them.
    type_qualifiers(event_relations, [&](std::size_t i) { return counted[i] != 0; }, column, "event relationship");
    if (!every) {
      std::size_t kept = 0;
      for (std::size_t i = 0; i < rows.size(); ++i) {
        if (!counted[i]) continue;
        if (kept != i) rows[kept] = std::move(rows[i]);
        ++kept;
      }
      rows.resize(kept);
    }
    log.relations = std::move(rows);
    if (!typed_qualifiers) log.relation_qualifier_dtype = classic_json::frame_qualifier_dtype(column.kind());
  }
  for (const auto& event : log.events) log.event_type_attributes.try_emplace(event.activity);
  const Json* raw_e2e = optional(root, "eventRelationships");
  if (raw_e2e == nullptr) raw_e2e = optional(root, "e2e");
  if (raw_e2e != nullptr) {
    if (!raw_e2e->is_array())
      throw std::invalid_argument("eventRelationships must be array");
    for (const auto& raw : raw_e2e->array()) {
      const auto& relation = obj(raw, "eventRelationships[]");
      const auto* source = optional(relation, "sourceEventId");
      if (source == nullptr) source = optional(relation, "source");
      const auto* target = optional(relation, "targetEventId");
      if (target == nullptr) target = optional(relation, "target");
      if (source == nullptr || target == nullptr)
        throw std::invalid_argument("eventRelationships requires sourceEventId and targetEventId");
      const auto source_id = str(*source, "sourceEventId");
      const auto target_id = str(*target, "targetEventId");
      if (!event_index.contains(source_id) || !event_index.contains(target_id))
        throw std::invalid_argument("eventRelationships references unknown event");
      const auto* qualifier = optional(relation, "qualifier");
      log.e2e.push_back({source_id, target_id,
                         qualifier == nullptr ? std::string{} : str(*qualifier, "qualifier")});
    }
  }
  // read_ocel2_json declares every global scope, empty.
  log.global_event_scope = true;
  log.global_object_scope = true;
  if (const auto* globals = optional(root, "globals")) {
    for (const auto& [key, value] : obj(*globals, "globals")) {
      log.globals[key] = scalar(value, key);
    }
  }
  // Round EO: read_ocel2_json's O2O frame is float64 when the file lists no
  // object link at all, str once it lists one, dangling or not (observed
  // black-box; see Ocel::untyped_o2o).
  log.untyped_o2o = log.o2o.empty();
  // The reference readers drop an object link to an unlisted object.
  std::erase_if(log.o2o, [&](const OcelO2oRelation& r) { return !object_index.contains(r.target_id); });
  // Round EJ: read_ocel2_json builds its events, objects and changes frames
  // from every listed row before it drops any (events and objects without
  // relations, empty names), so a column of ints with a missing cell in any
  // of those rows is float64, the ints floats, which the writers then
  // declare and print as floats (observed black-box). The rows that stay may
  // all hold a value, so the ints become floats here. A change row holds
  // only its own field.
  const auto floatify = [](auto& rows, const auto& observe, const auto& each_value) {
    ocel_frame::Columns columns;
    ocel_frame::observe_rows(columns, rows, observe);
    const auto floats = [&](const std::string& key) {
      const auto* stats = columns.stats(key);
      return stats != nullptr && stats->has_int && columns.dtype(key) == ocel_frame::Dtype::kFloat64;
    };
    if (std::none_of(columns.names().begin(), columns.names().end(), floats)) return;
    detail::in_parallel_parts(rows.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i)
        each_value(rows[i], [&](const std::string& key, OcelValue& value) {
          if (const auto* integer = std::get_if<std::int64_t>(&value); integer != nullptr && floats(key))
            value = static_cast<double>(*integer);
        });
    });
  };
  const auto observe_attributes = [](ocel_frame::Columns& columns, const auto& row) { columns.observe_row(row.attributes); };
  const auto each_attribute = [](auto& row, const auto& visit) {
    for (auto& attribute : row.attributes) visit(attribute.key, attribute.value);
  };
  floatify(log.events, observe_attributes, each_attribute);
  floatify(log.objects, observe_attributes, each_attribute);
  floatify(log.object_changes,
           [](ocel_frame::Columns& columns, const OcelObjectChange& change) {
             columns.add_rows(1);
             columns.observe(change.field, change.value);
           },
           [](OcelObjectChange& change, const auto& visit) { visit(change.field, change.value); });
  // Round EO: read_ocel2_json builds its changes frame from records of an
  // object id, type, "ocel:field", the field's value and "ocel:timestamp",
  // so its field column stands first and its time column after the first
  // change's field (observed black-box, g52_0223): write_ocel2_sqlite's type
  // tables show it for a field without a static value (OcelFrameHint).
  if (!log.object_changes.empty()) {
    ocel_frame::Columns columns;
    for (const auto& change : log.object_changes) columns.observe_change(change);
    log.change_frame_hint.columns = columns.names();
    log.change_frame_hint.field_at = 0;
    log.change_frame_hint.time_at = 2;
  }
  return log;
}

// What needs no escape goes out in one piece (round PV: a character at a time was most of writing a log).
void write_string(std::ostringstream& out, std::string_view s) {
  const auto plain = [](unsigned char c) { return c >= 0x20 && c != '"' && c != '\\'; };
  out.put('"');
  for (std::size_t at = 0; at < s.size();) {
    auto end = at;
    while (end < s.size() && plain(static_cast<unsigned char>(s[end]))) ++end;
    if (end != at) out.write(s.data() + at, static_cast<std::streamsize>(end - at));
    if (end == s.size()) break;
    const auto c = static_cast<unsigned char>(s[end]);
    switch (c) {
      case '"': out << "\\\""; break;
      case '\\': out << "\\\\"; break;
      case '\b': out << "\\b"; break;
      case '\f': out << "\\f"; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      default: out << "\\u00" << "0123456789abcdef"[(c >> 4) & 15] << "0123456789abcdef"[c & 15];
    }
    at = end + 1;
  }
  out.put('"');
}
// An OCDFG edge's key in its object type's map: "source->target". Activity
// names may hold "->" themselves, so two edges can share that text (a ->
// "b->c" and "a->b" -> c); a repeat gets "#2", "#3", ... so the JSON object
// keeps every edge. Readers take the pair from the edge's own fields.
std::string ocdfg_edge_key(std::set<std::string>& used, const std::string& source,
                           const std::string& target) {
  const std::string base = source + "->" + target;
  std::string key = base;
  for (std::size_t n = 2; !used.insert(key).second; ++n) key = base + "#" + std::to_string(n);
  return key;
}
void write_value(std::ostringstream& out, const OcelValue& value) {
  if (std::holds_alternative<std::nullptr_t>(value)) {
    out << "null";
  } else if (const auto* bool_value = std::get_if<bool>(&value)) {
    out << (*bool_value ? "true" : "false");
  } else if (const auto* int_value = std::get_if<std::int64_t>(&value)) {
    out << *int_value;
  } else if (const auto* double_value = std::get_if<double>(&value)) {
    // Python's repr, as the reference's json writer prints a float (the
    // shortest text that reads back as the same double); JSON has no NaN.
    if (std::isfinite(*double_value)) out << filtering_float_repr(*double_value);
    else out << "null";
  } else {
    write_string(out, std::get<std::string>(value));
  }
}
// A value as write_ocel2_json prints its frame cell: an integer in a float64
// column (one some row lacks, or one holding floats too) prints as a float.
// Round EK: a datetime (`date`) prints as its column holds it: "...Z" in a
// datetime64 column (fraction kept, declared), its isoformat in an object
// one (observed black-box).
void write_frame_value(std::ostringstream& out, const OcelValue& value,
                       ocel_frame::Dtype dtype, bool date = false) {
  if (date) {
    const auto& text = std::get<std::string>(value);
    write_string(out, dtype == ocel_frame::Dtype::kDatetime ? ocel_frame::datetime64_json_text(text)
                                                            : ocel_frame::object_datetime_text(text));
    return;
  }
  if (const auto* int_value = std::get_if<std::int64_t>(&value);
      int_value != nullptr && dtype == ocel_frame::Dtype::kFloat64) {
    write_value(out, OcelValue(static_cast<double>(*int_value)));
    return;
  }
  write_value(out, value);
}
// Keys in first-appearance order with the last value of a repeated key, as a
// Python dict built from the attributes keeps them.
void write_attrs(std::ostringstream& out, const std::vector<OcelAttribute>& attrs) {
  std::vector<std::pair<std::string_view, const OcelValue*>> ordered;
  std::unordered_map<std::string_view, std::size_t> index;
  for (const auto& a : attrs) {
    const auto [slot, added] = index.try_emplace(a.key, ordered.size());
    if (added) ordered.emplace_back(a.key, &a.value);
    else ordered[slot->second].second = &a.value;
  }
  out << '{'; bool first = true;
  for (const auto& [k, v] : ordered) { if (!first) out << ','; first = false; write_string(out, k); out << ':'; write_value(out, *v); }
  out << '}';
}

std::string classic_value_type(const OcelValue& value) {
  if (std::holds_alternative<bool>(value)) return "boolean";
  if (std::holds_alternative<std::int64_t>(value)) return "int";
  if (std::holds_alternative<double>(value)) return "float";
  return "string";
}

void collect_classic_types(const Ocel& log, OcelTypeCatalog& object_types,
                           OcelTypeCatalog& event_types) {
  object_types = log.object_type_attributes;
  event_types = log.event_type_attributes;
  for (const auto& object : log.objects) {
    auto& attributes = object_types[object.type];
    for (const auto& attribute : object.attributes) {
      auto& declared = attributes[attribute.key];
      if (declared.empty()) declared = classic_value_type(attribute.value);
    }
  }
  for (const auto& change : log.object_changes) {
    // Round EL: a change without a value declares no column (an OCEL 2.0
    // SQLite change of '' or of a field its table lacks: pm4py's changes
    // frame has no such column, see write_ocel_xml's KeyError).
    auto& attributes = object_types[change.object_type];
    if (std::holds_alternative<std::nullptr_t>(change.value) && !attributes.count(change.field)) continue;
    auto& declared = attributes[change.field];
    if (declared.empty()) declared = classic_value_type(change.value);
  }
  for (const auto& event : log.events) {
    auto& attributes = event_types[event.activity];
    for (const auto& attribute : event.attributes) {
      auto& declared = attributes[attribute.key];
      if (declared.empty()) declared = classic_value_type(attribute.value);
    }
  }
}

void write_classic_type_catalog(std::ostringstream& out,
                                const OcelTypeCatalog& catalog) {
  out << '{';
  bool first_type = true;
  for (const auto& [type, attributes] : catalog) {
    if (!first_type) out << ',';
    first_type = false;
    write_string(out, type);
    out << ':';
    out << '{';
    bool first_attribute = true;
    for (const auto& [name, declared_type] : attributes) {
      if (!first_attribute) out << ',';
      first_attribute = false;
      write_string(out, name);
      out << ':';
      write_string(out, declared_type.empty() ? "string" : declared_type);
    }
    out << '}';
  }
  out << '}';
}

// pm4py.write_ocel2_json, write_ocel2_xml and write_ocel_json (objects) drop
// an attribute whose name starts with "ocel:" (an OCEL CSV column such as
// "ocel:foo" or "ocel:eid.1"), which their frames take for a reserved column
// (observed black-box).
bool reference_drops_attribute(std::string_view key) { return key.starts_with("ocel:"); }

// write_ocel2_json declares each attribute as its frame column holds it, as
// write_ocel2_xml does: "float" for a float64 column (an integer attribute
// some object or event lacks is one), "date" for a timestamp attribute,
// otherwise "string" (also integer and boolean columns); its reader then casts
// the values to the declared type (observed black-box). "ocel:"-prefixed
// attributes are dropped (reference_drops_attribute).
using StandardTypeTable = ocel_frame::TypeDeclarations;

void collect_standard_types(const Ocel& log, StandardTypeTable& object_types,
                            StandardTypeTable& event_types, bool with_catalog = false) {
  ocel_frame::reference_type_declarations(log, object_types, event_types, with_catalog);
}

void write_standard_type_table(std::ostringstream& out,
                               const StandardTypeTable& types) {
  out << '[';
  bool first_type = true;
  for (const auto& [type, attributes] : types) {
    if (!first_type) out << ',';
    first_type = false;
    out << "{\"name\":";
    write_string(out, type);
    out << ",\"attributes\":[";
    bool first_attribute = true;
    for (const auto& [name, declared_type] : attributes) {
      if (!first_attribute) out << ',';
      first_attribute = false;
      out << "{\"name\":";
      write_string(out, name);
      out << ",\"type\":";
      write_string(out, declared_type.empty() ? "string" : declared_type);
      out << '}';
    }
    out << "]}";
  }
  out << ']';
}

// Round EW: an int or float qualifier (OcelQualifierKind) is a JSON number,
// as pm4py's JSON writers write it (observed black-box, probe ew q/wq.py);
// round EX: a bool one a JSON bool (probe ex p/wj.py).
void write_qualifier(std::ostringstream& out, const std::string& text, OcelQualifierKind kind) {
  if (kind == OcelQualifierKind::kBool) out << (text == "True" ? "true" : "false");
  else if (kind != OcelQualifierKind::kStr) out << text;
  else write_string(out, text);
}

// `relations` are one source object's o2o relations in log order.
void write_o2o(std::ostringstream& out, std::span<const OcelO2oRelation* const> relations) {
  out << '[';
  bool first = true;
  for (const auto* relation : relations) {
    if (!first) out << ',';
    first = false;
    out << "{\"ocel:oid\":";
    write_string(out, relation->target_id);
    out << ",\"ocel:qualifier\":";
    write_qualifier(out, relation->qualifier, relation->qualifier_kind);
    out << '}';
  }
  out << ']';
}

void write_e2e(std::ostringstream& out, const Ocel& log,
               bool standard_names) {
  std::vector<const OcelE2eRelation*> relations;
  relations.reserve(log.e2e.size());
  for (const auto& relation : log.e2e) relations.push_back(&relation);
  out << '[';
  for (std::size_t i = 0; i < relations.size(); ++i) {
    if (i != 0) out << ',';
    const auto& relation = *relations[i];
    if (standard_names) {
      out << "{\"sourceEventId\":";
      write_string(out, relation.source_id);
      out << ",\"targetEventId\":";
      write_string(out, relation.target_id);
      out << ",\"qualifier\":";
      write_string(out, relation.qualifier);
      out << '}';
    } else {
      out << "{\"ocel:eid\":";
      write_string(out, relation.source_id);
      out << ",\"ocel:eid_2\":";
      write_string(out, relation.target_id);
      out << ",\"ocel:qualifier\":";
      write_string(out, relation.qualifier);
      out << '}';
    }
  }
  out << ']';
}

void write_global_category(std::ostringstream& out, const Ocel& log,
                           std::string_view category) {
  std::map<std::string, const OcelValue*> values;
  const std::string prefix = std::string(category) + ".";
  for (const auto& [key, value] : log.globals) {
    if (key.rfind(prefix, 0) == 0) values.emplace(key.substr(prefix.size()), &value);
  }
  // write_ocel_json fills an undeclared event or object scope with its
  // defaults (an OCEL read from OCEL 2.0 XML, SQLite, CSV or OCEL 1.0 XML).
  if (values.empty() && category == "ocel:global-event" && !log.global_event_scope) {
    out << "{\"ocel:activity\":\"__INVALID__\"}";
    return;
  }
  if (values.empty() && category == "ocel:global-object" && !log.global_object_scope) {
    out << "{\"ocel:type\":\"__INVALID__\"}";
    return;
  }
  out << '{';
  bool first = true;
  for (const auto& [key, value] : values) {
    if (!first) out << ',';
    first = false;
    write_string(out, key);
    out << ':';
    write_value(out, *value);
  }
  out << '}';
}

// A change time pandas holds as NaT: the empty text (see
// ocel_frame::nat_time_text, an OCEL 2.0 JSON change without a time) and
// "NaT" as written.
bool nat_change_time(std::string_view text) { return text.empty() || text == "NaT"; }

const char* raw_time_name(OcelRawTime kind) {
  switch (kind) {
    case OcelRawTime::kStr: return "str";
    case OcelRawTime::kInt: return "int";
    case OcelRawTime::kFloat: return "float";
    case OcelRawTime::kNaN: return "nan";
    case OcelRawTime::kNull: return "none";
    default: return "";
  }
}

// A raw time as a JSON value: a str as a string, an int or float as the
// number Python's json writes (the text holds its digits or repr; a float
// repr without a dot or exponent cannot occur), NaN as NaN.
void write_raw_time(std::ostringstream& out, OcelRawTime kind, const std::string& text) {
  if (kind == OcelRawTime::kStr) write_string(out, text);
  else if (kind == OcelRawTime::kNaN) out << "NaN";
  else if (kind == OcelRawTime::kNull) out << "null";
  else if (text == "inf") out << "Infinity";
  else if (text == "-inf") out << "-Infinity";
  else out << text;
}

// Round EJ: write_ocel_json leaves out a NaT change time (observed
// black-box); the transport keeps it.
void write_object_changes(std::ostringstream& out, const Ocel& log, bool transport_markers) {
  std::vector<const OcelObjectChange*> changes;
  changes.reserve(log.object_changes.size());
  for (const auto& change : log.object_changes) changes.push_back(&change);
  std::unordered_map<std::string_view, std::string_view> object_type_of;
  if (!transport_markers)
    for (const auto& object : log.objects) object_type_of.emplace(object.id, object.type);
  const auto owner_of = [&](const OcelObjectChange& change) {
    std::string owner = change.object_type;
    if (owner.empty())
      if (const auto found = object_type_of.find(change.object_id); found != object_type_of.end())
        owner = std::string(found->second);
    return owner;
  };
  // Round EO: a download prints an int of a float64 changes frame column as
  // a float (observed black-box: read_ocel2_sqlite's union of the type
  // tables, see OcelFrameHint); the transport keeps the value.
  ocel_frame::Columns change_frame;
  if (!transport_markers) {
    change_frame.seed(log.change_frame_hint);
    for (const auto* change : changes) {
      change_frame.add_rows(1);
      change_frame.observe_change(*change, log.object_type_attributes, owner_of(*change));
    }
  }
  const auto write_cell = [&](const std::string& key, const OcelValue& value) {
    if (const auto* integer = std::get_if<std::int64_t>(&value);
        integer != nullptr && !transport_markers && change_frame.dtype(key) == ocel_frame::Dtype::kFloat64)
      write_value(out, OcelValue(static_cast<double>(*integer)));
    else
      write_value(out, value);
  };
  out << '[';
  bool first = true;
  for (const auto* change : changes) {
    if (!first) out << ',';
    first = false;
    out << "{\"ocel:oid\":";
    write_string(out, change->object_id);
    out << ",\"ocel:type\":";
    write_string(out, change->object_type);
    if (transport_markers) {
      out << ",\"ocel:timestamp\":";
      write_string(out, change->timestamp);
      if (change->raw_time != OcelRawTime::kNone)
        out << ",\"minera:rawTime\":\"" << raw_time_name(change->raw_time) << '"';
    }
    out << ",\"ocel:field\":";
    write_string(out, change->field);
    // Round EK: a download writes a change as write_ocel_json does (observed
    // black-box): a datetime value and the time as their isoformat, the time
    // after the value, no value key for a null value.
    const std::string owner = owner_of(*change);
    if (transport_markers || !std::holds_alternative<std::nullptr_t>(change->value)) {
      out << ',';
      write_string(out, change->field);
      out << ':';
      if (!transport_markers &&
          ocel_frame::reference_date_value(log.object_type_attributes, owner, *change))
        write_string(out, ocel_frame::object_datetime_text(std::get<std::string>(change->value)));
      else
        write_cell(change->field, change->value);
    }
    if (!transport_markers && change->raw_time != OcelRawTime::kNone) {
      if (!ocel_raw_time_missing(change->raw_time)) {
        out << ",\"ocel:timestamp\":";
        write_raw_time(out, change->raw_time, change->timestamp);
      }
    } else if (!transport_markers && !nat_change_time(change->timestamp)) {
      out << ",\"ocel:timestamp\":";
      write_string(out, ocel_frame::utc_timestamp_text(change->timestamp, 'T', "+00:00"));
    }
    // Round EN: the row's other non-null cells, read_ocel2_sqlite's
    // "@@cumcount" last (write_ocel_json prints every non-null cell of the
    // changes frame row, observed black-box); the transport keeps them so.
    for (const auto& cell : change->cells) {
      if (std::holds_alternative<std::nullptr_t>(cell.value)) continue;
      out << ',';
      write_string(out, cell.key);
      out << ':';
      if (!transport_markers &&
          ocel_frame::reference_date_value(log.object_type_attributes, owner, cell))
        write_string(out, ocel_frame::object_datetime_text(std::get<std::string>(cell.value)));
      else
        write_cell(cell.key, cell.value);
    }
    // Round FA: see OcelObjectChange::text (with "minera:textChanges").
    if (transport_markers && change->text) out << ",\"minera:text\":true";
    out << '}';
  }
  out << ']';
}

// Round EK: a download's vmap or ovmap, as write_ocel_json prints its frame
// cells: a datetime as its column holds it (write_frame_value).
// In the frame's column order, null cells left out (round EK, observed
// black-box). Round EO: an int as a float where the column prints as float64
// (Columns::printed_dtype).
// Round ER: write_ocel_json writes an "ocel:"-prefixed attribute (see
// reference_drops_attribute) of an event as a key of the event entry, after
// its time and before "ocel:vmap", and leaves an object's out (observed
// black-box, probe er h10); `prefixed` writes those keys (each after a
// comma), otherwise the map without them.
void write_frame_entries(std::ostringstream& out, const std::vector<OcelAttribute>& attrs,
                         const ocel_frame::Columns& frame, const OcelTypeCatalog& catalog,
                         const std::string& owner, bool prefixed) {
  std::vector<const OcelAttribute*> ordered;
  for (const auto* attribute : ocel_frame::frame_row(attrs, frame))
    if (reference_drops_attribute(attribute->key) == prefixed) ordered.push_back(attribute);
  if (!prefixed) out << '{';
  bool first = true;
  for (const auto* attribute : ordered) {
    if (!first || prefixed) out << ',';
    first = false;
    write_string(out, attribute->key);
    out << ':';
    const std::string& key = attribute->key;
    const OcelValue* v = &attribute->value;
    if (ocel_frame::reference_date_value(catalog, owner, *attribute)) {
      const auto& text = std::get<std::string>(*v);
      write_string(out, frame.dtype(key) == ocel_frame::Dtype::kDatetime ? ocel_frame::datetime64_json_text(text)
                                                                         : ocel_frame::object_datetime_text(text));
    } else if (const auto* integer = std::get_if<std::int64_t>(v);
               integer != nullptr && frame.printed_dtype(key) == ocel_frame::Dtype::kFloat64) {
      write_value(out, OcelValue(static_cast<double>(*integer)));
    } else {
      write_value(out, *v);
    }
  }
  if (!prefixed) out << '}';
}
void write_frame_attrs(std::ostringstream& out, const std::vector<OcelAttribute>& attrs,
                       const ocel_frame::Columns& frame, const OcelTypeCatalog& catalog,
                       const std::string& owner) {
  write_frame_entries(out, attrs, frame, catalog, owner, false);
}

}  // namespace

namespace {

const OcelValue* find_attribute(const std::vector<OcelAttribute>& attributes,
                                std::string_view key) {
  for (const auto& attribute : attributes) {
    if (attribute.key == key) return &attribute.value;
  }
  return nullptr;
}

std::string selector_value(const OcelValue& value, std::string_view selector,
                           std::string_view record_kind,
                           std::string_view record_id,
                           std::string_view family) {
  if (std::holds_alternative<std::nullptr_t>(value))
    throw std::invalid_argument(std::string(family) + " " +
                                std::string(record_kind) +
                                " selector '" + std::string(selector) +
                                "' is null for " + std::string(record_id));
  if (const auto* text = std::get_if<std::string>(&value)) {
    if (text->empty())
      throw std::invalid_argument(std::string(family) + " " +
                                  std::string(record_kind) +
                                  " selector '" + std::string(selector) +
                                  "' is empty for " + std::string(record_id));
    return *text;
  }
  if (const auto* boolean = std::get_if<bool>(&value))
    return *boolean ? "true" : "false";
  if (const auto* integer = std::get_if<std::int64_t>(&value))
    return std::to_string(*integer);
  const auto number = std::get<double>(value);
  if (!std::isfinite(number))
    throw std::invalid_argument(std::string(family) + " " +
                                std::string(record_kind) +
                                " selector '" + std::string(selector) +
                                "' is non-finite for " +
                                std::string(record_id));
  std::ostringstream rendered;
  rendered << std::setprecision(std::numeric_limits<double>::max_digits10)
           << number;
  return rendered.str();
}

std::string selected_event_activity(const OcelEvent& event,
                                    std::string_view selector,
                                    std::string_view family) {
  if (selector.empty() || selector == "activity" ||
      selector == "concept:name" || selector == "ocel:activity")
    return event.activity;
  const auto* value = find_attribute(event.attributes, selector);
  if (value == nullptr)
    throw std::invalid_argument(std::string(family) +
                                " event activity attribute '" +
                                std::string(selector) + "' is missing for " +
                                event.id);
  return selector_value(*value, selector, "event activity", event.id, family);
}

std::string selected_object_type(const OcelObject& object,
                                 std::string_view selector,
                                 std::string_view family) {
  if (selector.empty() || selector == "type" || selector == "object_type" ||
      selector == "ocel:type")
    return object.type;
  const auto* value = find_attribute(object.attributes, selector);
  if (value == nullptr)
    throw std::invalid_argument(std::string(family) +
                                " object type attribute '" +
                                std::string(selector) + "' is missing for " +
                                object.id);
  return selector_value(*value, selector, "object type", object.id, family);
}

}  // namespace

bool ocel_labels_are_canonical(std::string_view activity_attribute, std::string_view object_type_attribute) {
  const auto one_of = [](std::string_view name, std::initializer_list<std::string_view> names) {
    return std::find(names.begin(), names.end(), name) != names.end();
  };
  return one_of(activity_attribute, {"", "activity", "concept:name", "ocel:activity"}) &&
         one_of(object_type_attribute, {"", "type", "object_type", "ocel:type"});
}

Ocel project_ocel_labels(const Ocel& log, std::string_view activity_attribute,
                         std::string_view object_type_attribute,
                         std::string_view family) {
  Ocel projected = log;
  for (auto& event : projected.events)
    event.activity = selected_event_activity(event, activity_attribute, family);

  std::map<std::string, std::string> object_types;
  for (auto& object : projected.objects) {
    object.type = selected_object_type(object, object_type_attribute, family);
    object_types[object.id] = object.type;
  }
  for (auto& change : projected.object_changes) {
    const auto it = object_types.find(change.object_id);
    if (it != object_types.end()) change.object_type = it->second;
  }
  return projected;
}

Ocel project_ocpn_labels(const Ocel& log,
                         const OcpnDiscoveryOptions& options) {
  return project_ocel_labels(log, options.activity_attribute,
                             options.object_type_attribute, "OCPN");
}

static void sort_ocel_events(Ocel& log, OcelTimestampReader reader, bool keep_nanoseconds,
                             const std::vector<std::optional<std::int64_t>>* given_keys = nullptr);

// Puts rows in the order a list of their ids tells: each entry takes the next
// row of its id; rows no entry takes keep their order after them. The rows of
// an id are chained by number: a list for each of 600,000 events took longer
// than reading the document (round PU).
template <typename Row, typename IdOf>
static void order_rows_by_ids(std::vector<Row>& rows, const std::vector<std::string>& order, IdOf id_of) {
  constexpr auto kNone = static_cast<std::size_t>(-1);
  std::vector<std::size_t> next(rows.size(), kNone), places;
  places.reserve(rows.size());
  {
    std::unordered_map<std::string_view, std::size_t> first;
    for (std::size_t row = rows.size(); row-- > 0;) {
      const auto [found, added] = first.try_emplace(id_of(rows[row]), row);
      if (!added) next[row] = std::exchange(found->second, row);
    }
    auto found = first.end();
    for (std::size_t entry = 0; entry < order.size(); ++entry) {
      if (entry == 0 || order[entry] != order[entry - 1]) found = first.find(order[entry]);
      if (found == first.end() || found->second == kNone) continue;
      const auto row = found->second;
      found->second = next[row];
      next[row] = row;  // taken
      places.push_back(row);
    }
  }
  for (std::size_t row = 0; row < rows.size(); ++row)
    if (next[row] != row) places.push_back(row);
  std::vector<Row> ordered;
  ordered.reserve(rows.size());
  for (const auto row : places) ordered.push_back(std::move(rows[row]));
  rows = std::move(ordered);
}

// `scattered` tells whether the log's texts lie among what a tree of the document took (see ocel_settled.hpp).
static Ocel parse_ocel_json_names(std::string_view json, const OcelJsonLimits& limits,
                                 bool literal_names, bool* scattered = nullptr) {
  // pm4py reads the document with json.load: an object id repeated in the
  // classic "ocel:objects" (under another type, say) is the last entry, in
  // the place of the first.
  StandardListed listed;
  ClassicListed classic_listed;
  std::vector<std::string> keys;
  const auto parser = Parser(json, limits).last_repeated_key_wins().python_numbers();
  Json root = Parser(parser).parse([&](const std::string& key, const Json::Object& before, Parser& at) {
    return listed.take(key, before, at) || (!literal_names && classic_listed.take(key, before, at));
  }, &keys);  // parse_standard changes it
  ClassicListing listing;
  std::optional<Ocel> large_classic;
  if (classic_listed.any()) {
    large_classic = classic_listed.read(root, keys, listing);
    classic_listed = ClassicListed();
    if (!large_classic) {
      listing = ClassicListing();
      listed = StandardListed();
      root = Parser(parser).parse();
    }
  }
  if (listed.overtaken(keys)) {
    listed = StandardListed();
    root = Parser(parser).parse();
  }
  if (scattered) {
    const auto from_text = [](const auto& list, const auto& rows) { return list && list->from_trees * 20 <= rows(*list); };
    *scattered = !from_text(listed.events, [](const StandardEvents& list) { return list.events.size(); }) ||
                 !from_text(listed.objects, [](const StandardObjects& list) { return list.objects.size(); });
  }
  if (!root.is_object()) throw std::invalid_argument("OCEL root must be object");
  const auto& r = root.object();
  if(const auto* marker=optional(r,"minera:literalNames")) {
    if(!marker->is_bool())throw std::invalid_argument("minera:literalNames must be boolean");
    literal_names=literal_names || std::get<bool>(marker->value);
  }
  const bool standard = r.find("events") != r.end() || r.find("objects") != r.end();
  // Both reference JSON readers keep one relation per event and object (the
  // OCEL 2.0 reader the last one, its qualifier and place; the OCEL 1.0
  // reader the first place with the last qualifier). A document Minera wrote
  // for a log that relates an event to one object more than once (an OCEL
  // SQLite import keeps every event_object row) says so with
  // "minera:repeatedRelations" and keeps them all (round BZ).
  bool repeated_relations = false;
  if (const auto* marker = optional(r, "minera:repeatedRelations")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:repeatedRelations must be boolean");
    repeated_relations = std::get<bool>(marker->value);
  }
  // Round EE: a classic file reads as read_ocel_json walks it (see
  // parse_classic_reference); exact filter inputs with literal names keep
  // the former reading. A transport holding event times read_ocel_json
  // cannot read says so and keeps them.
  bool lenient_times = false;
  if (const auto* marker = optional(r, "minera:unreadableEventTimes")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:unreadableEventTimes must be boolean");
    lenient_times = std::get<bool>(marker->value);
  }
  // Round EW: int and float qualifiers of a transport (see serialize_ocel_json).
  bool typed_qualifiers = false;
  if (const auto* marker = optional(r, "minera:typedQualifiers")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:typedQualifiers must be boolean");
    typed_qualifiers = std::get<bool>(marker->value);
  }
  bool lenient_change_times = false;
  if (const auto* marker = optional(r, "minera:unreadableChangeTimes")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:unreadableChangeTimes must be boolean");
    lenient_change_times = std::get<bool>(marker->value);
  }
  const auto* keep_unrelated_marker = optional(r, "minera:keepUnrelated");
  const bool classic_reference = !standard && !literal_names;
  const bool keep_unrelated_flag = keep_unrelated_marker && keep_unrelated_marker->is_bool() &&
                                  std::get<bool>(keep_unrelated_marker->value);
  Ocel result = large_classic ? std::move(*large_classic)
                : standard ? parse_standard(const_cast<Json::Object&>(r), typed_qualifiers, repeated_relations, listed)
                : classic_reference
                    ? parse_classic_reference(root, repeated_relations, lenient_times,
                                              !keep_unrelated_flag && !optional(r, "minera:untypedRelations"),
                                              keep_unrelated_flag, listing, lenient_change_times,
                                              typed_qualifiers)
                    : parse_classic(r, literal_names, repeated_relations);
  // A document Minera wrote for a log whose relations or object changes are
  // not in the order the document nests them (an OCEL SQLite import: the
  // reference keeps event_object rows and object type table rows in their
  // own order, sorted by time) lists each relation's event, and each
  // change's object and field, in log order (round BY). Entries take the
  // nested ones per event, or per object and field, in turn; any left over
  // keep their nested order after them.
  if (const auto* marker = optional(r, "minera:relationOrder")) {
    const auto order = string_array(marker, "minera:relationOrder");
    order_rows_by_ids(result.relations, order, [](const OcelRelation& row) { return std::string_view(row.event_id); });
  }
  // O2O links nest per source object in both forms; "minera:o2oOrder" lists
  // each link's source in log order (the object_object row order of an OCEL
  // SQLite import), taken per source in turn like the relations (round BZ).
  if (const auto* marker = optional(r, "minera:o2oOrder")) {
    const auto order = string_array(marker, "minera:o2oOrder");
    order_rows_by_ids(result.o2o, order, [](const OcelO2oRelation& row) { return std::string_view(row.source_id); });
  }
  if (const auto* marker = optional(r, "minera:objectChangeOrder")) {
    const auto order = pair_array(marker, "minera:objectChangeOrder");
    std::map<std::pair<std::string, std::string>, std::deque<std::size_t>> pending;
    for (std::size_t index = 0; index < result.object_changes.size(); ++index)
      pending[{result.object_changes[index].object_id, result.object_changes[index].field}].push_back(index);
    std::vector<OcelObjectChange> ordered;
    std::vector<bool> taken(result.object_changes.size(), false);
    for (const auto& key : order) {
      const auto found = pending.find(key);
      if (found == pending.end() || found->second.empty()) continue;
      const auto index = found->second.front();
      found->second.pop_front();
      taken[index] = true;
      ordered.push_back(result.object_changes[index]);
    }
    for (std::size_t index = 0; index < result.object_changes.size(); ++index)
      if (!taken[index]) ordered.push_back(std::move(result.object_changes[index]));
    result.object_changes = std::move(ordered);
  }
  // A classic document Minera wrote for a log whose event times share one
  // non-zero offset (see serialize_ocel_json) keeps those texts as written;
  // their order is the same by wall clock and by instant.
  std::unordered_map<std::string, std::string> offset_times;
  if (const auto* marker = optional(r, "minera:eventTimeOffset")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:eventTimeOffset must be boolean");
    if (std::get<bool>(marker->value) && !standard)
      for (const auto& event : result.events) offset_times.emplace(event.id, event.timestamp);
  }
  // Round DU: a document Minera wrote for a log whose reference events frame
  // is naive (an OCEL CSV import without offsets, a playout; see
  // Ocel::naive_event_time_unit) names the frame's resolution and keeps the
  // texts as written, in either form.
  std::string naive_unit;
  if (const auto* marker = optional(r, "minera:naiveEventTimes")) {
    naive_unit = str(*marker, "minera:naiveEventTimes");
    if (naive_unit != "s" && naive_unit != "ms" && naive_unit != "us" && naive_unit != "ns")
      throw std::invalid_argument("minera:naiveEventTimes must be s, ms, us or ns");
    for (const auto& event : result.events) offset_times.emplace(event.id, event.timestamp);
  }
  // A document Minera wrote for a log with times past the microsecond (an
  // OCEL SQLite or CSV import, which the reference reads at nanoseconds)
  // says so, and keeps them; read_ocel_json and read_ocel2_json of any other
  // file keep microseconds (round BA). The OCEL 2.0 form carries the marker
  // too: the frontend opens an OCEL SQLite file as that form (round BB).
  bool keep_nanoseconds = false;
  if (const auto* marker = optional(r, "minera:nanoseconds")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:nanoseconds must be boolean");
    keep_nanoseconds = std::get<bool>(marker->value);
  }
  sort_ocel_events(result, standard ? OcelTimestampReader::kIsoFormat
                                    : OcelTimestampReader::kIsoFormatOrFileOrder,
                   keep_nanoseconds);
  if (!offset_times.empty())
    for (auto& event : result.events)
      if (const auto found = offset_times.find(event.id); found != offset_times.end())
        event.timestamp = found->second;
  // Round EZ: values the reference keeps as texts under a date declaration
  // (see OcelAttribute::text), before the date conversion.
  if (const auto* marker = optional(r, "minera:textValues")) {
    const auto refuse = [] {
      throw std::invalid_argument("minera:textValues must map events and objects to ids and their keys");
    };
    if (!marker->is_object()) refuse();
    for (const auto& [scope, ids] : marker->object()) {
      if ((scope != "events" && scope != "objects") || !ids.is_object()) refuse();
      std::unordered_map<std::string, std::unordered_set<std::string>> keys;
      for (const auto& [id, names] : ids.object()) {
        if (!names.is_array()) refuse();
        for (const auto& name : names.array()) {
          if (!name.is_string()) refuse();
          keys[id].insert(name.string());
        }
      }
      const auto mark = [&](const std::string& id, std::vector<OcelAttribute>& attributes) {
        const auto found = keys.find(id);
        if (found == keys.end()) return;
        for (auto& attribute : attributes)
          if (found->second.count(attribute.key)) attribute.text = true;
      };
      if (scope == "events")
        for (auto& event : result.events) mark(event.id, event.attributes);
      else
        for (auto& object : result.objects) mark(object.id, object.attributes);
    }
  }
  // read_ocel2_json converts declared date values (a text it cannot read
  // stays); read_ocel_json keeps them as text.
  if (standard) convert_ocel_date_attributes(result, OcelTimestampReader::kIsoFormatOrFileOrder);
  // Every reference reader (OCEL 1.0 and 2.0 JSON alike) drops events and
  // objects that take part in no event-object relation. A document Minera
  // wrote for an OCEL that holds such entries (an OCEL CSV import, whose
  // reference reader keeps them, or a filter or playout result of one) says
  // so, and keeps them: routes pass OCELs to each other as this JSON.
  bool keep_unrelated = false;
  if (const auto* marker = optional(r, "minera:keepUnrelated")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:keepUnrelated must be boolean");
    keep_unrelated = std::get<bool>(marker->value);
  }
  // Round DT: both reference JSON readers fail on a file that lists no event
  // (its events frame has no timestamp column to sort by), and read a file
  // that lists no object as an objects frame without columns, where every
  // later lookup of ocel:oid or ocel:type fails (observed black-box through
  // read_ocel_json and read_ocel2_json; see require_ocel_object_column).
  // Documents Minera wrote for a log whose reference reader keeps unrelated
  // entries (an OCEL CSV import) and literal names keep the native reading.
  // A document Minera wrote for a log without relations says whether its
  // relations frame is float64 ("minera:untypedRelations", see
  // Ocel::untyped_relations) and reads as that log, empty or not.
  const auto* untyped_marker = optional(r, "minera:untypedRelations");
  if (untyped_marker && !untyped_marker->is_bool())
    throw std::invalid_argument("minera:untypedRelations must be boolean");
  const bool reference_read = !literal_names && !keep_unrelated && !untyped_marker;
  // The classic reference reading raises that itself, and its frames keep
  // their columns when the filtering empties them.
  if (reference_read && !classic_reference && result.events.empty())
    throw std::invalid_argument("KeyError: 'ocel:timestamp'");
  const bool no_object_listed =
      reference_read && (classic_reference ? !listing.objects : result.objects.empty());
  // Both reference JSON readers drop events with an empty id or activity and
  // objects with an empty id or type (observed black-box); literal names
  // (exact filter inputs) keep them.
  // The classic reference reading filters its frames itself (an event can
  // stay without relations there); drop_empty_ocel_names then only clears
  // empty type names from the catalogs.
  if (!literal_names) drop_empty_ocel_names(result);
  if (!keep_unrelated && !classic_reference) drop_unrelated_ocel_entries(result);
  // Round EY: a missing qualifier the readers keep makes the relations
  // column an object one (classic_json::filled_qualifier_dtype); the rows
  // they drop before the fill are gone here.
  if (result.relation_qualifier_dtype && *result.relation_qualifier_dtype != OcelQualifierKind::kStr &&
      std::any_of(result.relations.begin(), result.relations.end(),
                  [](const OcelRelation& relation) { return relation.qualifier_kind == OcelQualifierKind::kStr; }))
    result.relation_qualifier_dtype = OcelQualifierKind::kStr;
  // A log whose reference frame is activity first (read from XML, see
  // Ocel::event_activity_first) keeps that order between routes.
  if (const auto* marker = optional(r, "minera:eventActivityFirst")) {
    if (!marker->is_bool())
      throw std::invalid_argument("minera:eventActivityFirst must be boolean");
    result.event_activity_first = std::get<bool>(marker->value) && !standard;
  }
  if (const auto* raw = optional(r, "minera:tableColumns")) {
    const auto& columns = obj(*raw, "minera:tableColumns");
    const auto read = [&](const char* name,
                          std::optional<std::vector<std::string>>& target) {
      if (const auto* value = optional(columns, name))
        target = string_array(value, name);
    };
    read("events", result.table_columns.events);
    read("objects", result.table_columns.objects);
    read("relations", result.table_columns.relations);
  }
  if (no_object_listed && !result.table_columns.objects)
    result.table_columns.objects.emplace();
  result.untyped_relations =
      untyped_marker ? std::get<bool>(untyped_marker->value)
                     : reference_read && (classic_reference ? !listing.relations : result.relations.empty());
  // Round EO: the O2O frame of read_ocel_json and read_ocel2_json is float64
  // when the file lists no object link (see Ocel::untyped_o2o).
  if (const auto* marker = optional(r, "minera:untypedO2o")) {
    if (!marker->is_bool()) throw std::invalid_argument("minera:untypedO2o must be boolean");
    result.untyped_o2o = std::get<bool>(marker->value);
  } else {
    result.untyped_o2o = !keep_unrelated && !literal_names &&
                         (classic_reference ? !listing.o2o : standard && result.untyped_o2o);
  }
  // Round EY: a classic document's date declarations (see
  // read_classic_dates_as_texts).
  if (!standard) {
    bool declared_dates = false;
    if (const auto* marker = optional(r, "minera:declaredDates")) {
      if (!marker->is_bool()) throw std::invalid_argument("minera:declaredDates must be boolean");
      declared_dates = std::get<bool>(marker->value);
    }
    if (!declared_dates) read_classic_dates_as_texts(result);
  }
  // Round EY: see Ocel::relation_qualifier_dtype (written with the
  // untyped markers).
  if (const auto* marker = optional(r, "minera:qualifierDtypes")) {
    const auto refuse = [] {
      throw std::invalid_argument("minera:qualifierDtypes must map relations or o2o to object, int64, float64 or bool");
    };
    if (!marker->is_object()) refuse();
    for (const auto& [key, value] : marker->object()) {
      if ((key != "relations" && key != "o2o") || !value.is_string()) refuse();
      const auto& name = value.string();
      const auto kind = name == "object"    ? OcelQualifierKind::kStr
                        : name == "int64"   ? OcelQualifierKind::kInt
                        : name == "float64" ? OcelQualifierKind::kFloat
                        : name == "bool"    ? OcelQualifierKind::kBool
                                            : (refuse(), OcelQualifierKind::kStr);
      (key == "relations" ? result.relation_qualifier_dtype : result.o2o_qualifier_dtype) = kind;
    }
  }
  // A document without the marker fixes the dtype its rows show, so a
  // filter that empties them keeps it (the reference read's frame).
  if (!result.relation_qualifier_dtype)
    result.relation_qualifier_dtype = ocel_qualifier_dtype(result.relations, std::nullopt);
  if (!result.o2o_qualifier_dtype) result.o2o_qualifier_dtype = ocel_qualifier_dtype(result.o2o, std::nullopt);
  result.naive_event_time_unit = std::move(naive_unit);
  if (const auto* marker = optional(r, "minera:noneEventTimes")) {
    if (!marker->is_bool()) throw std::invalid_argument("minera:noneEventTimes must be boolean");
    result.none_event_times = std::get<bool>(marker->value);
  }
  // Round FK: see Ocel::nanosecond_event_times.
  if (const auto* marker = optional(r, "minera:nanosecondEventTimes")) {
    if (!marker->is_bool()) throw std::invalid_argument("minera:nanosecondEventTimes must be boolean");
    result.nanosecond_event_times = std::get<bool>(marker->value);
  }
  // Round EM: see Ocel::event_frame_hint (written by serialize_ocel_json).
  if (const auto* marker = optional(r, "minera:frameHints")) {
    const auto& hints = obj(*marker, "minera:frameHints");
    const auto count = [](const Json& value, const char* name) -> std::size_t {
      if (value.is_uint()) return static_cast<std::size_t>(std::get<std::uint64_t>(value.value));
      if (value.is_int() && std::get<std::int64_t>(value.value) >= 0)
        return static_cast<std::size_t>(std::get<std::int64_t>(value.value));
      throw std::invalid_argument(std::string("minera:frameHints ") + name + " must be a count");
    };
    const auto read = [&](const char* name, OcelFrameHint& hint) {
      const auto* raw = optional(hints, name);
      if (raw == nullptr) return;
      const auto& entry = obj(*raw, "minera:frameHints");
      if (const auto* columns = optional(entry, "columns")) hint.columns = string_array(columns, "columns");
      if (const auto* dropped = optional(entry, "dropped")) {
        if (!dropped->is_array()) throw std::invalid_argument("minera:frameHints dropped must be array");
        for (const auto& item : dropped->array()) {
          if (!item.is_array() || (item.array().size() != 3 && item.array().size() != 4) ||
              !item.array()[0].is_string())
            throw std::invalid_argument("minera:frameHints dropped entries must be [key, kinds, present(, nulls)]");
          const auto kinds = count(item.array()[1], "kinds");
          if (kinds > 127) throw std::invalid_argument("minera:frameHints kinds must be below 128");
          hint.dropped.push_back({item.array()[0].string(), static_cast<unsigned char>(kinds),
                                  count(item.array()[2], "present"),
                                  item.array().size() == 4 ? count(item.array()[3], "nulls") : 0});
        }
      }
      if (const auto* rows = optional(entry, "rows")) hint.dropped_rows = count(*rows, "rows");
      // Round EN: the changes frame's field and time places (both or none).
      const auto* field = optional(entry, "field");
      const auto* time = optional(entry, "time");
      if ((field == nullptr) != (time == nullptr))
        throw std::invalid_argument("minera:frameHints field and time come together");
      if (field != nullptr) {
        hint.field_at = count(*field, "field");
        hint.time_at = count(*time, "time");
        if (*hint.field_at == *hint.time_at || *hint.field_at > hint.columns.size() + 1 ||
            *hint.time_at > hint.columns.size() + 1)
          throw std::invalid_argument("minera:frameHints field and time must be distinct places");
      }
      // Round EP: the frame's own columns among the attributes
      // (OcelFrameHint::reserved; -1 after every attribute column).
      if (const auto* reserved = optional(entry, "reserved")) {
        if (!reserved->is_array()) throw std::invalid_argument("minera:frameHints reserved must be array");
        for (const auto& item : reserved->array()) {
          if (!item.is_array() || item.array().size() != 2 || !item.array()[0].is_string())
            throw std::invalid_argument("minera:frameHints reserved entries must be [column, place]");
          const auto& place = item.array()[1];
          const bool end = place.is_int() && std::get<std::int64_t>(place.value) == -1;
          const std::size_t at = end ? kOcelHintEnd : count(place, "reserved place");
          if (!end && at > hint.columns.size())
            throw std::invalid_argument("minera:frameHints reserved place is past the columns");
          hint.reserved.emplace_back(item.array()[0].string(), at);
        }
      }
      // Round FC: an OCEL CSV read's str columns (OcelFrameHint::str_columns).
      if (const auto* str = optional(entry, "strColumns")) {
        if (!str->is_bool()) throw std::invalid_argument("minera:frameHints strColumns must be boolean");
        hint.str_columns = std::get<bool>(str->value);
      }
    };
    read("events", result.event_frame_hint);
    read("objects", result.object_frame_hint);
    read("changes", result.change_frame_hint);
  }
  // Round ES: both reference JSON readers lose an event attribute "@@index"
  // (see drop_reader_event_index); exact filter inputs with literal names
  // keep it.
  if (!literal_names) ocel_frame::drop_reader_event_index(result);
  return result;
}

namespace {

// The shape and calendar helpers are the shared fromisoformat reader's
// (python_isoformat.hpp); this driver adds the reference's error messages.
using detail::python_iso::digits;
using detail::python_iso::leap;
using detail::python_iso::monday_index;

// Wall-clock microseconds since 1970 of an ISO 8601 text as the reference
// OCEL JSON importers read it: extended or basic calendar and week dates, any
// single separator character, then clock fields and an optional Z or +/-
// offset that is validated and dropped. Throws with the reference message.
// The fixtures in minera_recheck_regression_tests and about 7,800 generated
// strings (shapes, separators, fractions, offsets) were checked against the
// pinned reference: every acceptance, value and message agrees.
std::int64_t iso_wall_microseconds(std::string_view original) {
  // A trailing Z reads as "+00:00" (so "2024-01-01Z" is midnight and a stray
  // character may precede it), also in the message, as observed.
  std::string spelled(original);
  if (!spelled.empty() && spelled.back() == 'Z') spelled.replace(spelled.size() - 1, 1, "+00:00");
  const auto invalid = [&](const std::string& reason = {}) {
    throw std::invalid_argument(reason.empty()
        ? "Invalid isoformat string: " + ocel_frame::python_str_repr(spelled) : reason);
  };
  const std::string_view text = spelled;
  if (text.size() < 7) invalid();
  // Where the date ends, from the shapes YYYY-MM-DD, YYYYMMDD, YYYY-Www[-D]
  // and YYYYWww[D].
  std::size_t date_end = 0;
  if (text.size() == 7) date_end = 7;
  else if (text[4] == '-') {
    if (text[5] == 'W') {
      if (text.size() < 8) invalid();
      if (text.size() > 8 && text[8] == '-') {
        if (text.size() == 9) invalid();
        date_end = text.size() > 10 && std::isdigit(static_cast<unsigned char>(text[10])) != 0 ? 8 : 10;
      } else date_end = 8;
    } else date_end = 10;
  } else if (text[4] == 'W') {
    std::size_t index = 7;
    while (index < text.size() && std::isdigit(static_cast<unsigned char>(text[index])) != 0) ++index;
    date_end = index < 9 ? index : (index % 2 == 0 ? 7 : 8);
  } else date_end = 8;
  if (date_end > text.size()) invalid();
  const auto date = text.substr(0, date_end);
  int year = 0, month = 1, day = 1, week = 0, weekday = 1;
  bool week_date = false;
  if (!digits(date, 0, 4, year)) invalid();
  if (date.size() > 5 && date[4] == '-' && date[5] == 'W') {
    week_date = true;
    if (!digits(date, 6, 2, week)) invalid();
    if (date.size() == 10) {
      if (date[8] != '-' || !digits(date, 9, 1, weekday)) invalid();
    } else if (date.size() != 8) invalid();
  } else if (date.size() > 4 && date[4] == '-') {
    if (date.size() != 10 || date[7] != '-' || !digits(date, 5, 2, month) ||
        !digits(date, 8, 2, day)) invalid();
  } else if (date.size() > 4 && date[4] == 'W') {
    week_date = true;
    if (!digits(date, 5, 2, week)) invalid();
    if (date.size() == 8) {
      if (!digits(date, 7, 1, weekday)) invalid();
    } else if (date.size() != 7) invalid();
  } else if (date.size() != 8 || !digits(date, 4, 2, month) ||
             !digits(date, 6, 2, day)) invalid();
  // A week date is checked with its shape, before the clock and offset.
  if (week_date) {
    const auto january_first = monday_index(detail::python_iso::days_from_civil(year, 1, 1));
    const int weeks = january_first == 3 || (january_first == 2 && leap(year)) ? 53 : 52;
    if (week < 1 || week > weeks || weekday < 1 || weekday > 7) invalid();
  }
  int clock[3] = {0, 0, 0};
  std::int64_t micro = 0;
  if (date_end < text.size()) {
    const auto time = text.substr(date_end + 1);  // any one separator character
    const auto zone = time.find_first_of("Z+-");
    const int read = detail::python_iso::clock(time.substr(0, zone), clock, micro);
    if (read < 0 || (zone == std::string_view::npos && read != 0)) invalid();
    if (zone != std::string_view::npos) {
      if (time[zone] == 'Z') {
        if (zone + 1 != time.size()) invalid();
      } else {
        int offset[3] = {0, 0, 0};
        std::int64_t offset_micro = 0;
        if (detail::python_iso::clock(time.substr(zone + 1), offset, offset_micro) != 0) invalid();
        if (offset[0] * 3600 + offset[1] * 60 + offset[2] >= 86400) {
          // The message ends with the offset's timedelta repr.
          const std::int64_t sign = time[zone] == '-' ? -1 : 1;
          const std::int64_t total = sign * ((offset[0] * 3600LL + offset[1] * 60LL + offset[2]) * 1000000 + offset_micro);
          const std::int64_t unit = 86400LL * 1000000;
          const std::int64_t days = total >= 0 ? total / unit : -((-total + unit - 1) / unit);
          const std::int64_t rest = total - days * unit;
          std::string repr = "datetime.timedelta(days=" + std::to_string(days);
          if (rest / 1000000 != 0) repr += ", seconds=" + std::to_string(rest / 1000000);
          if (rest % 1000000 != 0) repr += ", microseconds=" + std::to_string(rest % 1000000);
          invalid("offset must be a timedelta strictly between -timedelta(hours=24) and timedelta(hours=24), not " + repr + ").");
        }
      }
    }
  }
  // Calendar ranges are checked after the whole shape, as observed.
  // Year 0 fails as a calendar date; as a week date it fails converting to one.
  if (year < 1) invalid(week_date ? "month must be in 1..12" : "year " + std::to_string(year) + " is out of range");
  std::int64_t days = 0;
  if (week_date) {
    const auto january_fourth = detail::python_iso::days_from_civil(year, 1, 4);
    days = january_fourth - monday_index(january_fourth) + (week - 1) * 7 + (weekday - 1);
  } else {
    if (month < 1 || month > 12) invalid("month must be in 1..12");
    static constexpr int kDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    const int last = month == 2 && leap(year) ? 29 : kDays[month - 1];
    if (day < 1 || day > last) invalid("day is out of range for month");
    days = detail::python_iso::days_from_civil(year, month, day);
  }
  if (clock[0] > 23) invalid("hour must be in 0..23");
  if (clock[1] > 59) invalid("minute must be in 0..59");
  if (clock[2] > 59) invalid("second must be in 0..59");
  return (days * 86400 + clock[0] * 3600 + clock[1] * 60 + clock[2]) * 1000000 + micro;
}

// OCEL 2.0 XML falls back to dateutil when fromisoformat fails. That value
// keeps its own offset (it is not made naive and stamped UTC like the ISO
// reading), so pandas compares an offset value by its instant, and a value
// without one is naive, which the reference cannot sort next to aware ones.
struct LenientTimestamp {
  std::int64_t microseconds;  // the UTC instant when aware, else the wall clock
  bool aware;
};

constexpr std::string_view kMonthAbbreviations[] = {"jan", "feb", "mar", "apr", "may", "jun",
                                                     "jul", "aug", "sep", "oct", "nov", "dec"};
constexpr std::string_view kMonthNames[] = {"january", "february", "march",     "april",
                                            "may",     "june",     "july",      "august",
                                            "september", "october", "november", "december"};
constexpr std::string_view kWeekdayNames[] = {"mon", "tue", "wed", "thu", "fri", "sat", "sun",
                                              "monday", "tuesday", "wednesday", "thursday",
                                              "friday", "saturday", "sunday"};

std::string lower_ascii(std::string_view text) {
  std::string out(text);
  for (auto& ch : out) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  return out;
}

int month_from_word(std::string_view word) {
  const auto lowered = lower_ascii(word);
  for (int month = 0; month < 12; ++month)
    if (lowered == kMonthAbbreviations[month] || lowered == kMonthNames[month]) return month + 1;
  return lowered == "sept" ? 9 : 0;
}

// pm4py's dateutil fallback for a text fromisoformat refuses (round EB,
// observed black-box on dateutil 2.9): dateutil.parser.parse with today's
// date for missing fields, fuzzy for read_ocel2_xml (unknown words and
// numbers that fit no field are skipped), not for read_ocel2_json. Throws
// dateutil's error; nullopt for a text outside the port's model (characters
// beyond printable ASCII, integers past 18 digits, a zone named like the
// host's own) and for an offset of a day or more: dateutil keeps it, and
// whether pandas then raises depends on the other values of the column
// (declared).
std::optional<LenientTimestamp> dateutil_reading(std::string_view text, bool fuzzy) {
  const auto reading = pandas_to_datetime::dateutil_parser_parse(text, fuzzy);
  if (!reading) return std::nullopt;
  const auto& v = reading->value;
  const std::int64_t wall =
      (detail::python_iso::days_from_civil(v.year, v.month, v.day) * 86400 + v.hour * 3600LL +
       v.minute * 60LL + v.second) * 1000000 + v.nanoseconds / 1000;
  if (!reading->offset_seconds) return LenientTimestamp{wall, false};
  const auto offset = *reading->offset_seconds;
  if (offset >= 86400 || offset <= -86400) return std::nullopt;
  return LenientTimestamp{wall - offset * 1000000, true};
}

// Whether dateutil's fuzzy reading certainly finds no date: no digit and no
// month or weekday word.
bool certainly_not_a_date(std::string_view text) {
  if (std::any_of(text.begin(), text.end(), [](char ch) { return std::isdigit(static_cast<unsigned char>(ch)) != 0; }))
    return false;
  for (std::size_t p = 0; p < text.size();) {
    if (std::isalpha(static_cast<unsigned char>(text[p])) == 0) { ++p; continue; }
    const std::size_t begin = p;
    while (p < text.size() && std::isalpha(static_cast<unsigned char>(text[p])) != 0) ++p;
    const auto token = text.substr(begin, p - begin);
    if (month_from_word(token)) return false;
    const auto lowered = lower_ascii(token);
    for (const auto name : kWeekdayNames) if (lowered == name) return false;
  }
  return true;
}

// "YYYY-MM-DDTHH:MM:SS[.ffffff|.fffffffff]+00:00" for a UTC value, the
// isoformat of what the reference stores; native readers take it as is.
// `suffix` replaces "+00:00": "Z" (the same UTC value) or "" (a naive one).
std::string utc_timestamp_text(std::int64_t seconds, std::uint32_t nanoseconds,
                               std::string_view suffix = "+00:00") {
  std::int64_t days = seconds >= 0 ? seconds / 86400 : -((-seconds + 86399) / 86400);
  const std::int64_t clock = seconds - days * 86400;
  // civil_from_days (Howard Hinnant).
  days += 719468;
  const std::int64_t era = (days >= 0 ? days : days - 146096) / 146097;
  const std::int64_t day_of_era = days - era * 146097;
  const std::int64_t year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146096) / 365;
  const std::int64_t day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
  const std::int64_t mp = (5 * day_of_year + 2) / 153;
  const std::int64_t day = day_of_year - (153 * mp + 2) / 5 + 1;
  const std::int64_t month = mp < 10 ? mp + 3 : mp - 9;
  const std::int64_t year = year_of_era + era * 400 + (month <= 2);
  char buffer[64];
  int length = std::snprintf(buffer, sizeof buffer, "%04lld-%02lld-%02lldT%02lld:%02lld:%02lld",
                             static_cast<long long>(year), static_cast<long long>(month),
                             static_cast<long long>(day), static_cast<long long>(clock / 3600),
                             static_cast<long long>(clock / 60 % 60), static_cast<long long>(clock % 60));
  std::string out(buffer, static_cast<std::size_t>(length));
  if (nanoseconds % 1000 != 0) {
    length = std::snprintf(buffer, sizeof buffer, ".%09u", nanoseconds);
    out.append(buffer, static_cast<std::size_t>(length));
  } else if (nanoseconds != 0) {
    length = std::snprintf(buffer, sizeof buffer, ".%06u", nanoseconds / 1000);
    out.append(buffer, static_cast<std::size_t>(length));
  }
  return out.append(suffix);
}

std::string utc_timestamp_text(std::int64_t microseconds, std::string_view suffix = "+00:00") {
  const std::int64_t seconds =
      microseconds >= 0 ? microseconds / 1000000 : -((-microseconds + 999999) / 1000000);
  return utc_timestamp_text(seconds, static_cast<std::uint32_t>((microseconds - seconds * 1000000) * 1000),
                            suffix);
}

// Whether the native readers take `text` as the value `microseconds` the
// reference stores: a UTC one (no non-zero offset of its own, and an offset
// at all: the reference stamps a naive text UTC), or a naive one when
// `aware` is false (an OCEL 2.0 XML dateutil value without an offset).
// Otherwise the stored text is replaced (stored_timestamp_text) so filters,
// features, statistics and exporters see the value the reference stores.
// A text with digits past the microsecond is respelled too: these readers
// keep microseconds (fromisoformat drops the rest: "01:54:16.000000001Z" is
// 01:54:16), where native parsing would keep the nanoseconds (round AZ: OCDFG
// edge durations were a microsecond off). `truncates` is false for the event
// and change times of the classic JSON, which routes use as a lossless
// transport (read_ocel_json keeps microseconds there too; declared).
bool natively_stored(std::string_view text, std::int64_t microseconds, bool aware = true,
                     bool truncates = true) {
  const auto exact = parse_timestamp_exact(text);
  if (!exact || exact->timezone_aware != aware ||
      (exact->timezone_aware && exact->offset_minutes != 0) ||
      (truncates && exact->nanoseconds % 1000 != 0))
    return false;
  const auto native = parse_timestamp_microseconds(text);
  return native && *native == microseconds;
}

// The text stored for `text` when natively_stored refuses it. A naive event
// time is stamped "Z", as the reference JSON writers spell an event time, so
// a naive document written back as JSON reads like theirs; an object change
// (whose time they print as isoformat), an offset and a shape native does
// not read become "+00:00", and a naive dateutil value stays naive.
std::string stored_timestamp_text(std::string_view text, std::int64_t microseconds,
                                  bool event, bool aware = true) {
  if (!aware) return utc_timestamp_text(microseconds, "");
  const auto exact = parse_timestamp_exact(text);
  // An ISO shape the native parser does not read ("20200101T100000") is
  // naive when it still reads with a "Z" appended (an offset would not).
  bool naive = exact && !exact->timezone_aware;
  if (!exact) {
    try {
      naive = iso_wall_microseconds(std::string(text) + "Z") == microseconds;
    } catch (const std::invalid_argument&) {
      naive = false;
    }
  }
  return utc_timestamp_text(microseconds, event && naive ? "Z" : "+00:00");
}

}  // namespace

bool ocel_reference_generated_global(std::string_view key, const OcelValue& value) {
  const auto* text = std::get_if<std::string>(&value);
  if (key == "ocel:global-event.ocel:activity" || key == "ocel:global-object.ocel:type")
    return text != nullptr && *text == "__INVALID__";
  if (key == "ocel:global-log.version" || key == "ocel:global-log.ocel:version")
    return text != nullptr && *text == "1.0";
  if (key == "ocel:global-log.ordering" || key == "ocel:global-log.ocel:ordering")
    return text != nullptr && *text == "timestamp";
  // The attribute-name and object-type lists (flattened by older readers).
  return key == "ocel:global-log.attribute-names" || key == "ocel:global-log.object-types" ||
         key == "ocel:global-log.ocel:attribute-names" ||
         key == "ocel:global-log.ocel:object-types";
}

namespace {
// Whether an object link, event link or object change names a missing event or object.
bool other_rows_name_missing_ids(const Ocel& log, const ocel_ids::PlaceTable& events, const ocel_ids::PlaceTable& objects) {
  return std::any_of(log.o2o.begin(), log.o2o.end(),
                     [&](const OcelO2oRelation& relation) {
                       return !objects.contains(relation.source_id) || !objects.contains(relation.target_id);
                     }) ||
         std::any_of(log.e2e.begin(), log.e2e.end(),
                     [&](const OcelE2eRelation& relation) {
                       return !events.contains(relation.source_id) || !events.contains(relation.target_id);
                     }) ||
         std::any_of(log.object_changes.begin(), log.object_changes.end(),
                     [&](const OcelObjectChange& change) { return !objects.contains(change.object_id); });
}
// Whether any of them, or a relation, does (no reader leaves one; the writers
// refuse it themselves when they validate references).
bool ocel_has_dangling_references(const Ocel& log, const ocel_ids::Relations& ids) {
  for (std::size_t i = 0; i < log.relations.size(); ++i)
    if (!ids.listed(i)) return true;
  return other_rows_name_missing_ids(log, ids.events, ids.objects);
}
bool ocel_has_unrelated_entries(const Ocel& log, const ocel_ids::Relations& ids) {
  std::vector<char> event_related(ids.events.size()), object_related(ids.objects.size());
  for (std::size_t i = 0; i < log.relations.size(); ++i) {
    if (!ids.listed(i)) return true;
    event_related[ids.event_of[i]] = object_related[ids.object_of[i]] = 1;
  }
  const auto all = [](const std::vector<char>& flags) { return std::find(flags.begin(), flags.end(), 0) == flags.end(); };
  return !all(event_related) || !all(object_related) || other_rows_name_missing_ids(log, ids.events, ids.objects);
}
}  // namespace

bool ocel_has_unrelated_entries(const Ocel& log) { return ocel_has_unrelated_entries(log, *ocel_ids::relations_of(log)); }

const Ocel& ocel_written_entries(const Ocel& log, std::optional<Ocel>& storage) {
  {
    const auto numbered = ocel_ids::relations_of(log);
    const auto& ids = *numbered;
    if (!ocel_has_unrelated_entries(log, ids)) return log;
    // A dangling reference stays for the writer's own validation to refuse.
    if (ocel_has_dangling_references(log, ids)) return log;
  }
  storage.emplace(log);
  drop_unrelated_ocel_entries(*storage);
  return *storage;
}

void drop_unrelated_ocel_entries(Ocel& log) {
  // Which rows stay (round OK: by the ids' places; sets of texts took most of a second on 2.5 million relations).
  std::vector<char> events, objects, relations, o2o, e2e, changes;
  {
    const ocel_ids::Relations ids(log);
    std::vector<char> event_related(ids.events.size()), object_related(ids.objects.size());
    relations.resize(log.relations.size());
    for (std::size_t i = 0; i < log.relations.size(); ++i) {
      if (!ids.listed(i)) continue;
      relations[i] = 1;
      event_related[ids.event_of[i]] = 1;
      object_related[ids.object_of[i]] = 1;
    }
    const auto flag = [](const auto& rows, std::vector<char>& kept, const auto& stays) {
      kept.resize(rows.size());
      detail::in_parallel_parts(rows.size(), 20'000, [&](std::size_t begin, std::size_t end) {
        for (auto i = begin; i < end; ++i) kept[i] = stays(rows[i]) ? 1 : 0;
      });
    };
    const auto related = [](const ocel_ids::PlaceTable& table, const std::vector<char>& flags, const std::string& id) {
      const auto place = table.find(id);
      return place != ocel_ids::kNoPlace && flags[place];
    };
    const auto event = [&](const std::string& id) { return related(ids.events, event_related, id); };
    const auto object = [&](const std::string& id) { return related(ids.objects, object_related, id); };
    flag(log.events, events, [&](const OcelEvent& row) { return event(row.id); });
    flag(log.objects, objects, [&](const OcelObject& row) { return object(row.id); });
    flag(log.o2o, o2o, [&](const OcelO2oRelation& row) { return object(row.source_id) && object(row.target_id); });
    flag(log.e2e, e2e, [&](const OcelE2eRelation& row) { return event(row.source_id) && event(row.target_id); });
    flag(log.object_changes, changes, [&](const OcelObjectChange& row) { return object(row.object_id); });
  }
  const auto all = [](const std::vector<char>& kept) { return std::find(kept.begin(), kept.end(), 0) == kept.end(); };
  if (all(events) && all(objects) && all(relations) && all(o2o) && all(e2e) && all(changes)) return;
  // Round EM: the frames keep what the dropped rows add (OcelFrameHint).
  ocel_frame::hint_dropped_rows(
      log, [&](const OcelEvent& row) { return !events[static_cast<std::size_t>(&row - log.events.data())]; },
      [&](const OcelObject& row) { return !objects[static_cast<std::size_t>(&row - log.objects.data())]; },
      [&](const OcelObjectChange& row) { return !changes[static_cast<std::size_t>(&row - log.object_changes.data())]; });
  const auto keep = [&](auto& rows, const std::vector<char>& kept) {
    std::size_t to = 0;
    for (std::size_t i = 0; i < rows.size(); ++i) {
      if (!kept[i]) continue;
      if (to != i) rows[to] = std::move(rows[i]);
      ++to;
    }
    rows.erase(rows.begin() + static_cast<std::ptrdiff_t>(to), rows.end());
  };
  keep(log.events, events);
  keep(log.objects, objects);
  keep(log.relations, relations);
  keep(log.o2o, o2o);
  keep(log.e2e, e2e);
  keep(log.object_changes, changes);
}

void drop_empty_ocel_names(Ocel& log) {
  std::unordered_set<std::string> dropped_events;
  std::unordered_set<std::string> dropped_objects;
  for (const auto& event : log.events)
    if (event.id.empty() || event.activity.empty()) dropped_events.insert(event.id);
  for (const auto& object : log.objects)
    if (object.id.empty() || object.type.empty()) dropped_objects.insert(object.id);
  log.event_type_attributes.erase("");
  log.object_type_attributes.erase("");
  if (dropped_events.empty() && dropped_objects.empty()) return;
  const auto event_gone = [&](const std::string& id) {
    return id.empty() || dropped_events.count(id) != 0;
  };
  const auto object_gone = [&](const std::string& id) {
    return id.empty() || dropped_objects.count(id) != 0;
  };
  // Round EM: the frames keep what the dropped rows add (OcelFrameHint).
  ocel_frame::hint_dropped_rows(
      log, [&](const OcelEvent& event) { return event_gone(event.id); },
      [&](const OcelObject& object) { return object_gone(object.id); },
      [&](const OcelObjectChange& change) { return object_gone(change.object_id); });
  std::erase_if(log.events, [&](const OcelEvent& event) { return event_gone(event.id); });
  std::erase_if(log.objects, [&](const OcelObject& object) { return object_gone(object.id); });
  std::erase_if(log.relations, [&](const OcelRelation& relation) {
    return event_gone(relation.event_id) || object_gone(relation.object_id);
  });
  std::erase_if(log.o2o, [&](const OcelO2oRelation& relation) {
    return object_gone(relation.source_id) || object_gone(relation.target_id);
  });
  std::erase_if(log.e2e, [&](const OcelE2eRelation& relation) {
    return event_gone(relation.source_id) || event_gone(relation.target_id);
  });
  std::erase_if(log.object_changes, [&](const OcelObjectChange& change) {
    return object_gone(change.object_id);
  });
}

namespace {

// convert_ocel_date_value; with `stamp_naive_change` false a naive dateutil
// change value of read_ocel2_json stays naive. Returns whether the value is
// a naive dateutil reading.
bool convert_date_value(OcelValue& value, OcelTimestampReader reader, bool change, bool stamp_naive_change) {
  auto* text = std::get_if<std::string>(&value);
  if (text == nullptr) return false;
  std::optional<std::int64_t> microseconds;
  bool aware = true, lenient_route = false;
  try {
    microseconds = iso_wall_microseconds(*text);
  } catch (const std::invalid_argument&) {
    if (reader == OcelTimestampReader::kIsoFormat) throw;
    if (reader != OcelTimestampReader::kDateutil &&
        reader != OcelTimestampReader::kIsoFormatOrFileOrder)
      return false;
    std::optional<LenientTimestamp> lenient;
    if (reader == OcelTimestampReader::kDateutil) {
      // read_ocel2_xml reads fuzzy and raises dateutil's error.
      lenient = dateutil_reading(*text, true);
      if (!lenient) {
        if (certainly_not_a_date(*text))
          throw std::invalid_argument("String does not contain a date: " + *text);
        return false;  // outside the native model: kept as written
      }
    } else {
      // read_ocel2_json keeps any text dateutil does not read (observed
      // black-box), and one outside the native model.
      try {
        lenient = dateutil_reading(*text, false);
      } catch (const std::invalid_argument&) {
        return false;
      }
      if (!lenient) return false;
    }
    // read_ocel2_json makes a change column of naive values UTC, so a naive
    // dateutil value there is stamped UTC (its event and object values stay
    // naive), observed black-box; read_ocel2_xml keeps it naive.
    microseconds = lenient->microseconds;
    aware = lenient->aware ||
            (stamp_naive_change && change && reader == OcelTimestampReader::kIsoFormatOrFileOrder);
    lenient_route = true;
  }
  // A text with surrounding white space, or any text fromisoformat refuses
  // ("... 20:40z"), is not kept as written: the reference reads it through
  // dateutil and stores the datetime.
  const bool padded = !text->empty() &&
                      (std::isspace(static_cast<unsigned char>(text->front())) != 0 ||
                       std::isspace(static_cast<unsigned char>(text->back())) != 0);
  // A change value keeps "+00:00", an event or object value "Z", as the
  // reference JSON writers spell them.
  // A space-separated clock is respelled with 'T', as the reference stores
  // a datetime ("1999-09-08 13:37Z" is written "1999-09-08T13:37:00Z").
  const bool spaced = text->size() > 10 && (*text)[10] == ' ';
  if (!padded && !lenient_route && !spaced && natively_stored(*text, *microseconds, aware) && !(change && text->ends_with('Z')))
    return false;
  *text = utc_timestamp_text(*microseconds, !aware ? "" : change ? "+00:00" : "Z");
  return !aware;
}

}  // namespace

void convert_ocel_date_value(OcelValue& value, OcelTimestampReader reader, bool change) {
  convert_date_value(value, reader, change, true);
}

void check_ocel2_xml_date_text(std::string_view text) {
  try {
    iso_wall_microseconds(text);
    return;
  } catch (const std::invalid_argument&) {
  }
  if (!dateutil_reading(text, true) && certainly_not_a_date(text))
    throw std::invalid_argument("String does not contain a date: " + std::string(text));
}

// Round EU: read_ocel2_xml reads a time fromisoformat refuses through
// dateutil, which keeps an offset of a day or more, and builds its events
// frame of every event it read (also those it drops later). pandas keeps a
// time column whose values all share one such offset, and raises the
// datetime module's own error when the column mixes one with any other
// zone or with naive times (observed black-box, probes eu x1 xoff*.py and
// xsafe.py). Date attributes and change times with such offsets read.
void check_ocel2_xml_event_time_offsets(const Ocel& log) {
  std::optional<std::int64_t> shared;
  bool day_offset = false, other = false;
  for (const auto& event : log.events) {
    std::optional<std::int64_t> offset;
    try {
      (void)iso_wall_microseconds(event.timestamp);
    } catch (const std::invalid_argument&) {
      try {
        const auto reading = pandas_to_datetime::dateutil_parser_parse(event.timestamp, true);
        if (reading && reading->offset_seconds &&
            (*reading->offset_seconds >= 86400 || *reading->offset_seconds <= -86400))
          offset = reading->offset_seconds;
      } catch (const std::invalid_argument&) {
      }
    }
    if (!offset) {
      other = true;
      continue;
    }
    day_offset = true;
    if (shared && *shared != *offset) other = true;
    shared = offset;
  }
  if (day_offset && other)
    throw std::invalid_argument(
        "offset must be a timedelta strictly between -timedelta(hours=24) and timedelta(hours=24).");
}

void convert_ocel_date_attributes(Ocel& log, OcelTimestampReader reader) {
  // read_ocel2_xml converts a type naming "date" (case-sensitive: "Date",
  // "time" and "timestamp" stay text), read_ocel2_json one naming "date" or
  // "time" in any case (observed black-box).
  const auto declared = [reader](const OcelTypeCatalog& catalog, const std::string& owner,
                                 const std::string& key) {
    const auto schema = catalog.find(owner);
    if (schema == catalog.end()) return false;
    const auto found = schema->second.find(key);
    if (found == schema->second.end()) return false;
    if (reader == OcelTimestampReader::kDateutil)
      return found->second.find("date") != std::string::npos;
    const auto type = lower_ascii(found->second);
    return type.find("date") != std::string::npos || type.find("time") != std::string::npos;
  };
  // Round PV: a log that declares no date is not walked, others in parts.
  const auto any_declared = [&](const OcelTypeCatalog& catalog) {
    return std::any_of(catalog.begin(), catalog.end(), [&](const auto& schema) {
      return std::any_of(schema.second.begin(), schema.second.end(),
                         [&](const auto& attribute) { return declared(catalog, schema.first, attribute.first); });
    });
  };
  const auto convert = [reader](OcelValue& value, bool change) {
    convert_ocel_date_value(value, reader, change);
  };
  // Round EZ: a value the reference keeps as a text stays (OcelAttribute::text).
  const auto convert_rows = [&](auto& rows, const OcelTypeCatalog& catalog, const auto& owner_of) {
    if (!any_declared(catalog)) return;
    detail::in_parallel_parts(rows.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i)
        for (auto& attribute : rows[i].attributes)
          if (!attribute.text && declared(catalog, owner_of(rows[i]), attribute.key)) convert(attribute.value, false);
    });
  };
  convert_rows(log.events, log.event_type_attributes,
               [](const OcelEvent& event) -> const std::string& { return event.activity; });
  convert_rows(log.objects, log.object_type_attributes,
               [](const OcelObject& object) -> const std::string& { return object.type; });
  if (log.object_changes.empty() || !any_declared(log.object_type_attributes)) return;
  std::unordered_map<std::string_view, std::string_view> object_types;
  if (std::any_of(log.object_changes.begin(), log.object_changes.end(),
                  [](const OcelObjectChange& change) { return change.object_type.empty(); }))
    for (const auto& object : log.objects) object_types.emplace(object.id, object.type);
  // read_ocel2_json stamps a field's naive change values UTC only when the
  // field's column of the changes frame holds nothing but naive datetimes
  // (and missing values): next to a text, a number or an aware value the
  // column stays object and a naive dateutil value stays naive (round EB,
  // observed black-box).
  const bool json = reader == OcelTimestampReader::kIsoFormatOrFileOrder;
  std::vector<std::size_t> naive_changes;
  std::set<std::string> mixed_fields;
  for (std::size_t index = 0; index < log.object_changes.size(); ++index) {
    auto& change = log.object_changes[index];
    std::string type = change.object_type;
    if (type.empty())
      if (const auto found = object_types.find(change.object_id); found != object_types.end())
        type = std::string(found->second);
    bool naive = false;
    if (!change.text && declared(log.object_type_attributes, type, change.field))
      naive = json ? convert_date_value(change.value, reader, true, false) : (convert(change.value, true), false);
    if (naive) naive_changes.push_back(index);
    else if (json && !std::holds_alternative<std::nullptr_t>(change.value)) mixed_fields.insert(change.field);
  }
  for (const auto index : naive_changes) {
    auto& change = log.object_changes[index];
    if (!mixed_fields.count(change.field)) std::get<std::string>(change.value) += "+00:00";
  }
}

void sort_ocel_events_by_timestamp(Ocel& log, bool nanoseconds) {
  sort_ocel_events_by_timestamp(log, nanoseconds ? OcelTimestampReader::kInstantNanoseconds
                                                 : OcelTimestampReader::kIsoFormat);
}

void sort_ocel_events_by_timestamp(Ocel& log, OcelTimestampReader reader) {
  sort_ocel_events(log, reader, false);
}

namespace {
// -1, 0, 1 as Python compares an int or float with another, exactly.
int python_number_compare(const OcelSqliteTime& a, const OcelSqliteTime& b) {
  if (a.kind == OcelSqliteTime::Kind::kInteger && b.kind == OcelSqliteTime::Kind::kInteger)
    return a.integer < b.integer ? -1 : a.integer > b.integer ? 1 : 0;
  if (a.kind == OcelSqliteTime::Kind::kReal && b.kind == OcelSqliteTime::Kind::kReal)
    return a.real < b.real ? -1 : a.real > b.real ? 1 : 0;
  const bool flip = a.kind == OcelSqliteTime::Kind::kReal;
  const std::int64_t integer = flip ? b.integer : a.integer;
  const double real = flip ? a.real : b.real;
  int result = 0;  // integer against real
  if (real >= 9223372036854775808.0) {
    result = -1;
  } else if (real < -9223372036854775808.0) {
    result = 1;
  } else {
    const auto whole = static_cast<std::int64_t>(std::trunc(real));
    const double fraction = real - std::trunc(real);
    if (integer != whole) result = integer < whole ? -1 : 1;
    else if (fraction != 0) result = fraction > 0 ? -1 : 1;
  }
  return flip ? -result : result;
}

std::vector<pandas_to_datetime::Cell> sqlite_time_cells(const std::vector<OcelSqliteTime>& times,
                                                        const std::vector<const std::string*>& texts) {
  namespace ptd = pandas_to_datetime;
  std::vector<ptd::Cell> cells(times.size());
  for (std::size_t i = 0; i < times.size(); ++i) {
    auto& cell = cells[i];
    switch (times[i].kind) {
      case OcelSqliteTime::Kind::kNull: break;
      case OcelSqliteTime::Kind::kInteger:
        cell.kind = ptd::Cell::Kind::kInteger;
        cell.integer = times[i].integer;
        break;
      case OcelSqliteTime::Kind::kReal:
        cell.kind = ptd::Cell::Kind::kReal;
        cell.real = times[i].real;
        break;
      case OcelSqliteTime::Kind::kText:
        cell.kind = ptd::Cell::Kind::kText;
        cell.text = *texts[i];
        break;
      case OcelSqliteTime::Kind::kBlob:
        cell.kind = ptd::Cell::Kind::kBlob;
        break;
    }
  }
  return cells;
}

// The text native keeps for a time pandas read as `instant`: the text itself
// when native reads the same instant from it (and no naive reading of an
// aware value), else the instant's UTC text; NaT is the empty text.
std::string sqlite_time_text(const std::string& text, const OcelSqliteTime& time,
                             const std::optional<pandas_to_datetime::UtcInstant>& instant) {
  if (!instant) return {};
  const auto native = parse_timestamp_exact(text);
  if (native && native->seconds == instant->seconds && native->nanoseconds == instant->nanoseconds &&
      (native->timezone_aware || !instant->aware) && time.kind == OcelSqliteTime::Kind::kText)
    return text;
  return utc_timestamp_text(instant->seconds, instant->nanoseconds, instant->aware ? "+00:00" : "Z");
}

// Round EL: a time of a column pandas leaves as it is keeps its Python type
// and value (see OcelRawTime): the integer's digits, the float's repr, the
// text, NaN for NULL.
OcelRawTime raw_sqlite_time(const OcelSqliteTime& time, std::string& text) {
  switch (time.kind) {
    case OcelSqliteTime::Kind::kInteger:
      text = std::to_string(time.integer);
      return OcelRawTime::kInt;
    case OcelSqliteTime::Kind::kReal:
      if (std::isnan(time.real)) {
        text.clear();
        return OcelRawTime::kNaN;
      }
      text = python::float_repr(time.real);
      return OcelRawTime::kFloat;
    case OcelSqliteTime::Kind::kText: return OcelRawTime::kStr;
    default: text.clear(); return time.none ? OcelRawTime::kNull : OcelRawTime::kNaN;
  }
}

}  // namespace

// pm4py.read_ocel2_sqlite reads the event time column with pandas: the
// type tables' columns concatenate (read_sql's dtype per table: int64 when
// every value is an integer, float64 for numbers with NULLs or reals, else
// object), a numeric column stays numbers, and an object column goes
// through pd.to_datetime(utc=True, format="mixed"), which leaves it as it is
// when it raises (round EB, observed black-box).
// Its first half reads the times, which takes most of the time and touches the events alone (round PW): the keys the
// events sort by, or none where their texts are the times.
std::optional<std::vector<std::optional<std::int64_t>>> read_ocel2_sqlite_event_times(
    std::vector<OcelEvent>& events, const std::vector<OcelSqliteTime>& times, OcelSqliteTimeColumn column) {
  namespace ptd = pandas_to_datetime;
  if (times.size() != events.size()) throw std::logic_error("read_ocel2_sqlite_event_times: one time per event");
  std::vector<std::optional<std::int64_t>> keys(times.size());
  if (column != OcelSqliteTimeColumn::kObject) {
    // Numbers sort as numbers (declared: native keeps their texts), NaN last.
    for (std::size_t i = 0; i < times.size(); ++i) {
      const auto& time = times[i];
      if (time.kind == OcelSqliteTime::Kind::kInteger && column == OcelSqliteTimeColumn::kInteger) {
        keys[i] = time.integer;
      } else if (time.kind == OcelSqliteTime::Kind::kInteger || time.kind == OcelSqliteTime::Kind::kReal) {
        double value = time.kind == OcelSqliteTime::Kind::kInteger ? static_cast<double>(time.integer) : time.real;
        if (std::isnan(value)) continue;
        if (value == 0) value = 0;  // -0.0 ties with 0.0
        std::int64_t bits;
        std::memcpy(&bits, &value, sizeof bits);
        keys[i] = bits >= 0 ? bits : bits ^ std::numeric_limits<std::int64_t>::max();
      }
    }
    return keys;
  }
  std::vector<const std::string*> event_texts;
  event_texts.reserve(times.size());
  for (const auto& event : events) event_texts.push_back(&event.timestamp);
  const auto cells = sqlite_time_cells(times, event_texts);
  std::optional<std::vector<std::optional<ptd::UtcInstant>>> instants;
  bool raised = false;
  try {
    instants = ptd::to_datetime_utc_mixed(cells);
  } catch (const std::invalid_argument&) {
    raised = true;
  }
  if (instants) {
    // Each event keeps its text when native reads it as pandas' instant;
    // otherwise it becomes that instant's UTC text, NaT an empty text.
    std::vector<std::string> texts(times.size());
    detail::in_parallel_parts(times.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i) texts[i] = sqlite_time_text(events[i].timestamp, times[i], (*instants)[i]);
    });
    for (std::size_t i = 0; i < times.size(); ++i) events[i].timestamp = std::move(texts[i]);
    return std::nullopt;
  }
  // A column pandas leaves as it is sorts its numbers first (by value), then
  // its texts as Python sorts them (code points, which is UTF-8 byte order),
  // NULL and NaN last, each group stably (observed black-box). Blobs among
  // them are outside the model (native's reading of the texts).
  const auto is_number = [&](std::size_t i) {
    return times[i].kind == OcelSqliteTime::Kind::kInteger ||
           (times[i].kind == OcelSqliteTime::Kind::kReal && !std::isnan(times[i].real));
  };
  bool blobs = false;
  for (const auto& time : times) blobs = blobs || time.kind == OcelSqliteTime::Kind::kBlob;
  if (!raised || blobs) {
    return std::nullopt;
  }
  const auto compare = [&](std::size_t left, std::size_t right) -> int {
    return python_number_compare(times[left], times[right]);
  };
  std::vector<std::size_t> numbers, texts;
  for (std::size_t i = 0; i < times.size(); ++i) {
    if (is_number(i)) numbers.push_back(i);
    else if (times[i].kind == OcelSqliteTime::Kind::kText) texts.push_back(i);
  }
  std::stable_sort(numbers.begin(), numbers.end(),
                   [&](std::size_t left, std::size_t right) { return compare(left, right) < 0; });
  std::stable_sort(texts.begin(), texts.end(), [&](std::size_t left, std::size_t right) {
    return events[left].timestamp < events[right].timestamp;
  });
  std::int64_t rank = 0;
  for (std::size_t k = 0; k < numbers.size(); ++k) {
    if (k > 0 && compare(numbers[k - 1], numbers[k]) != 0) ++rank;
    keys[numbers[k]] = rank;
  }
  ++rank;
  for (std::size_t k = 0; k < texts.size(); ++k) {
    if (k > 0 && events[texts[k]].timestamp != events[texts[k - 1]].timestamp) ++rank;
    keys[texts[k]] = rank;
  }
  for (std::size_t i = 0; i < times.size(); ++i)
    events[i].raw_time = raw_sqlite_time(times[i], events[i].timestamp);
  return keys;
}

void sort_ocel2_sqlite_events(Ocel& log, const std::vector<std::optional<std::int64_t>>* keys) {
  sort_ocel_events(log, OcelTimestampReader::kInstantNanoseconds, false, keys);
}

// Round EL: pm4py.read_ocel2_sqlite reads the change frame's time column as
// it reads the event column (sort_ocel2_sqlite_events): the change rows'
// times only (the object tables' base rows play no part) through
// pd.to_datetime(utc=True, format="mixed"), integers and floats as
// nanoseconds since the epoch, then a stable sort by time with NaT last; a
// column pandas leaves as it is sorts its numbers first, then its texts as
// Python sorts them, NULL last (observed black-box, probe el cp.py). The
// changes come in the reference frame's order before the sort (each table's
// rows by place, then type), `times` one per change. Round EM: a numeric
// column (`column`: every table read is int64, or int64 and float64, by
// read_sql's dtype over all of its rows) skips pd.to_datetime and keeps its
// numbers, sorted by value with NaN last, the ints of a float64 column
// floats (observed black-box, probe em ct.py).
void sort_ocel2_sqlite_changes(Ocel& log, const std::vector<OcelSqliteTime>& given_times,
                               OcelSqliteTimeColumn column) {
  namespace ptd = pandas_to_datetime;
  auto& changes = log.object_changes;
  if (given_times.size() != changes.size()) throw std::logic_error("sort_ocel2_sqlite_changes: one time per change");
  auto times = given_times;
  if (column == OcelSqliteTimeColumn::kReal)
    for (auto& time : times)
      if (time.kind == OcelSqliteTime::Kind::kInteger) {
        time.kind = OcelSqliteTime::Kind::kReal;
        time.real = static_cast<double>(time.integer);
      }
  std::vector<const std::string*> texts;
  texts.reserve(changes.size());
  for (const auto& change : changes) texts.push_back(&change.timestamp);
  const auto cells = sqlite_time_cells(times, texts);
  std::optional<std::vector<std::optional<ptd::UtcInstant>>> instants;
  bool raised = column != OcelSqliteTimeColumn::kObject;
  if (!raised) {
    try {
      instants = ptd::to_datetime_utc_mixed(cells);
    } catch (const std::invalid_argument&) {
      raised = true;
    }
  }
  bool blobs = false;
  for (const auto& time : times) blobs = blobs || time.kind == OcelSqliteTime::Kind::kBlob;
  std::vector<std::size_t> order(changes.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  if (instants) {
    for (std::size_t i = 0; i < changes.size(); ++i)
      changes[i].timestamp = sqlite_time_text(changes[i].timestamp, times[i], (*instants)[i]);
    const auto& read = *instants;
    std::stable_sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) {
      const auto& a = read[left];
      const auto& b = read[right];
      if (!a || !b) return a.has_value() && !b.has_value();
      return std::tie(a->seconds, a->nanoseconds) < std::tie(b->seconds, b->nanoseconds);
    });
  } else if (raised && !blobs) {
    // Numbers first (by value), then texts (code points), NULL and NaN last.
    const auto group = [&](std::size_t i) {
      const auto& time = times[i];
      if (time.kind == OcelSqliteTime::Kind::kInteger ||
          (time.kind == OcelSqliteTime::Kind::kReal && !std::isnan(time.real)))
        return 0;
      return time.kind == OcelSqliteTime::Kind::kText ? 1 : 2;
    };
    std::stable_sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) {
      const int a = group(left), b = group(right);
      if (a != b) return a < b;
      if (a == 0) return python_number_compare(times[left], times[right]) < 0;
      if (a == 1) return changes[left].timestamp < changes[right].timestamp;
      return false;
    });
    for (std::size_t i = 0; i < changes.size(); ++i)
      changes[i].raw_time = raw_sqlite_time(times[i], changes[i].timestamp);
  } else {
    // Outside the model (blobs, readings to_datetime leaves out): native's
    // reading of the texts, the frame order when one is unreadable.
    std::vector<std::pair<std::int64_t, std::int64_t>> read;
    bool readable = true;
    for (const auto& change : changes) {
      const auto instant = parse_timestamp_exact(change.timestamp);
      if (!instant) { readable = false; break; }
      read.emplace_back(instant->seconds, instant->nanoseconds);
    }
    if (readable)
      std::stable_sort(order.begin(), order.end(),
                       [&](std::size_t left, std::size_t right) { return read[left] < read[right]; });
  }
  std::vector<OcelObjectChange> sorted;
  sorted.reserve(order.size());
  for (const auto index : order) sorted.push_back(std::move(changes[index]));
  changes = std::move(sorted);
}

// read_ocel_xml builds the time column from each event's typed value, so a
// column holding texts or floats is an object or float column, which pandas
// sorts as described at sort_ocel_xml_events (round ED, observed black-box).
void sort_ocel_xml_events(Ocel& log, const std::vector<OcelXmlTime>& times) {
  using Kind = OcelXmlTime::Kind;
  if (times.size() != log.events.size()) throw std::logic_error("sort_ocel_xml_events: one time per event");
  const auto is_float = [&](std::size_t i) {
    return times[i].kind == Kind::kFloat && !std::isnan(times[i].real);
  };
  bool dates = false, floats = false, texts = false, missing = false;
  for (std::size_t i = 0; i < times.size(); ++i) {
    dates = dates || times[i].kind == Kind::kDate;
    floats = floats || is_float(i);
    texts = texts || times[i].kind == Kind::kText;
    missing = missing || times[i].kind == Kind::kMissing ||
              (times[i].kind == Kind::kFloat && std::isnan(times[i].real));
  }
  if (!floats && !texts && !missing) {
    sort_ocel_events(log, OcelTimestampReader::kIsoFormat, false);
    return;
  }
  if (dates && floats)
    throw std::invalid_argument("'values' is not ordered, please explicitly specify the categories "
                                "order by passing in a categories argument.");
  // Dates (or floats) first by value, then texts by code points (UTF-8 byte
  // order), each group stably; missing times last.
  std::vector<std::int64_t> wall(times.size(), 0);
  std::vector<std::size_t> numbers, words;
  for (std::size_t i = 0; i < times.size(); ++i) {
    auto& text = log.events[i].timestamp;
    switch (times[i].kind) {
      case Kind::kDate:
        wall[i] = iso_wall_microseconds(text);
        if (!natively_stored(text, wall[i])) text = stored_timestamp_text(text, wall[i], true);
        numbers.push_back(i);
        break;
      case Kind::kFloat:
        if (std::isnan(times[i].real)) {
          text.clear();  // NaN sorts and reads as a missing time
        } else {
          text = ocel_frame::float_repr(times[i].real);
          numbers.push_back(i);
        }
        break;
      case Kind::kText:
        words.push_back(i);
        break;
      case Kind::kMissing:
        text.clear();
        break;
    }
  }
  const auto less = [&](std::size_t left, std::size_t right) {
    if (times[left].kind == Kind::kDate) return wall[left] < wall[right];
    return times[left].real < times[right].real;
  };
  std::stable_sort(numbers.begin(), numbers.end(), less);
  std::stable_sort(words.begin(), words.end(), [&](std::size_t left, std::size_t right) {
    return log.events[left].timestamp < log.events[right].timestamp;
  });
  std::vector<std::optional<std::int64_t>> keys(times.size());
  std::int64_t rank = 0;
  for (std::size_t k = 0; k < numbers.size(); ++k) {
    if (k > 0 && less(numbers[k - 1], numbers[k])) ++rank;
    keys[numbers[k]] = rank;
  }
  ++rank;
  for (std::size_t k = 0; k < words.size(); ++k) {
    if (k > 0 && log.events[words[k]].timestamp != log.events[words[k - 1]].timestamp) ++rank;
    keys[words[k]] = rank;
  }
  sort_ocel_events(log, OcelTimestampReader::kIsoFormat, false, &keys);
}

// `keep_nanoseconds`: a classic document Minera wrote with the
// "minera:nanoseconds" marker keeps the digits past the microsecond.
// `given_keys` (SQLite, a column pandas keeps as numbers or texts): the
// event order's keys, nullopt last; event texts stay as they are.
static void sort_ocel_events(Ocel& log, OcelTimestampReader reader, bool keep_nanoseconds,
                             const std::vector<std::optional<std::int64_t>>* given_keys) {
  // The key is the timestamp at the importer's precision: SQLite keeps
  // nanoseconds of the instant, the JSON and XML importers microseconds of
  // the ISO wall-clock fields (an OCEL 2.0 XML dateutil fallback with an
  // offset keys on its instant).
  std::vector<std::tuple<std::int64_t, std::int64_t, std::size_t>> keys;
  bool aware = false, naive = false, unknown = false;  // kDateutil readings
  // Each stored text becomes the value the reference stores: the wall clock
  // stamped UTC for an ISO reading, the UTC instant for SQLite and for an
  // aware dateutil value, the wall clock for a naive one.
  const bool truncates = !keep_nanoseconds;
  // SQLite events without a time (NaT) go after every dated event, in their
  // order, as pandas places NaT last (observed black-box).
  std::vector<std::size_t> undated;
  // The times are read in parts, on several threads (round PV).
  struct Part {
    std::vector<std::tuple<std::int64_t, std::int64_t, std::size_t>> keys;
    std::vector<std::pair<std::size_t, std::string>> rewrites;
    std::vector<std::size_t> undated;
    bool aware = false, naive = false, unknown = false;
  };
  const auto store = [&](Part& part, std::size_t index, std::int64_t microseconds, bool aware = true) {
    const auto& text = log.events[index].timestamp;
    if (!natively_stored(text, microseconds, aware, truncates))
      part.rewrites.emplace_back(index, stored_timestamp_text(text, microseconds, true, aware));
  };
  std::mutex mutex;
  std::map<std::size_t, Part> parts;  // by their first event
  detail::in_parallel_parts(log.events.size(), 20'000, [&](std::size_t begin, std::size_t end) {
    Part part;
    if (reader != OcelTimestampReader::kInstantNanoseconds || given_keys) part.keys.reserve(end - begin);
    for (auto index = begin; index < end; ++index) {
      const auto& text = log.events[index].timestamp;
      if (given_keys) {
        if (const auto& key = (*given_keys)[index]) part.keys.emplace_back(*key, 0, index);
        else part.undated.push_back(index);
      } else if (log.events[index].raw_time != OcelRawTime::kNone) {
        part.unknown = true;  // round EL: a raw time keeps the file order
      } else if (reader == OcelTimestampReader::kInstantNanoseconds) {
        if (text.empty()) { part.undated.push_back(index); continue; }
        const auto instant = parse_timestamp_exact(text);
        if (!instant) { part.unknown = true; continue; }
        // A naive text is the UTC instant, stamped as the reference does.
        if (instant->timezone_aware && instant->offset_minutes != 0)
          part.rewrites.emplace_back(index, utc_timestamp_text(instant->seconds, instant->nanoseconds));
        else if (!instant->timezone_aware)
          part.rewrites.emplace_back(index, utc_timestamp_text(instant->seconds, instant->nanoseconds, "Z"));
        part.keys.emplace_back(instant->seconds, instant->nanoseconds, index);
      } else if (reader == OcelTimestampReader::kIsoFormatOrFileOrder) {
        try {
          const auto wall = iso_wall_microseconds(text);
          store(part, index, wall);
          part.keys.emplace_back(wall, 0, index);
        } catch (const std::invalid_argument&) {
          part.unknown = true;
        }
      } else if (reader == OcelTimestampReader::kDateutil) {
        std::optional<std::int64_t> wall;
        try {
          wall = iso_wall_microseconds(text);
        } catch (const std::invalid_argument&) {
        }
        if (wall) {
          store(part, index, *wall);
          part.keys.emplace_back(*wall, 0, index);
          part.aware = true;
        } else if (const auto lenient = dateutil_reading(text, true)) {
          (lenient->aware ? part.aware : part.naive) = true;
          store(part, index, lenient->microseconds, lenient->aware);
          part.keys.emplace_back(lenient->microseconds, 0, index);
        } else if (certainly_not_a_date(text)) {
          throw std::invalid_argument("String does not contain a date: " + text);
        } else {
          part.unknown = true;  // a shape native does not read: keep file order
        }
      } else {
        const auto wall = iso_wall_microseconds(text);
        store(part, index, wall);
        part.keys.emplace_back(wall, 0, index);
      }
    }
    const std::lock_guard<std::mutex> lock(mutex);
    parts.emplace(begin, std::move(part));
  });
  keys.reserve(log.events.size());
  for (auto& [begin, part] : parts) {
    keys.insert(keys.end(), part.keys.begin(), part.keys.end());
    undated.insert(undated.end(), part.undated.begin(), part.undated.end());
    for (auto& [index, text] : part.rewrites) log.events[index].timestamp = std::move(text);
    aware = aware || part.aware;
    naive = naive || part.naive;
    unknown = unknown || part.unknown;
  }
  parts.clear();
  // Round EN: the reference builds the events frame in file order and sorts
  // it after, so its columns keep the file's first appearance (observed
  // black-box, read_ocel2_json): the frame hint keeps that order when the
  // sorted events would give another.
  const auto column_names = [&] {
    ocel_frame::Columns frame;
    frame.seed(log.event_frame_hint);
    ocel_frame::observe_rows(frame, log.events, [](ocel_frame::Columns& part, const OcelEvent& event) {
      for (const auto& attribute : event.attributes) part.register_column(attribute.key);
    });
    return frame.names();
  };
  const auto file_columns = column_names();
  const auto keep_file_columns = [&] {
    if (column_names() != file_columns) log.event_frame_hint.columns = file_columns;
  };
  // Object changes take the same reading as events, so a change keeps its
  // value through every export format. A text the reader cannot take, and a
  // 1970-01-01T00:00:00 base entry (kept raw by the reference), stays as is.
  // read_ocel2_xml and read_ocel2_json keep a change time of "0" as its text
  // too. Round EN: read_ocel2_xml's kept texts are strs in its frame (next
  // to the datetimes an object column); read_ocel2_json converts the column
  // with pd.to_datetime(utc=True) after, so they are strs only when a text
  // pandas cannot read ("0") keeps the column object (observed black-box,
  // probes en xt.py, jt.py). The routes and writers see the strs.
  const bool standard = reader == OcelTimestampReader::kDateutil || reader == OcelTimestampReader::kIsoFormat;
  bool kept_texts = reader == OcelTimestampReader::kDateutil;
  // Round EO: a text the reader cannot take at all (a "+25:00" offset)
  // keeps the column object too, and stays a str there next to the
  // datetimes (observed black-box, g52_0020: write_ocel2_sqlite then writes
  // the datetimes and NULL for the str).
  const auto unreadable_change_time = [](const std::string& text) {
    if (ocel_frame::pandas_nat_time_text(text)) return false;
    try {
      (void)iso_wall_microseconds(text);
      return false;
    } catch (const std::invalid_argument&) {
      return true;
    }
  };
  if (reader == OcelTimestampReader::kIsoFormat)
    for (const auto& change : log.object_changes)
      if (change.raw_time == OcelRawTime::kNone &&
          (change.timestamp == "0" ||
           (change.timestamp.starts_with("1970-01-01T00:00:00") && !parse_timestamp_exact(change.timestamp)) ||
           unreadable_change_time(change.timestamp)))
        kept_texts = true;
  for (auto& change : log.object_changes) {
    const auto& text = change.timestamp;
    if (change.raw_time != OcelRawTime::kNone) continue;  // round EL: kept as read
    if (text.starts_with("1970-01-01T00:00:00") || (standard && text == "0")) {
      if (kept_texts) change.raw_time = OcelRawTime::kStr;
      // Round EO: read_ocel2_json's pd.to_datetime(utc=True) of a datetime
      // column reads a naive one as UTC, as its other naive change times
      // (observed black-box, g52_0164); an aware one stays for the writers'
      // UTC instant.
      const auto exact = reader == OcelTimestampReader::kIsoFormat && !kept_texts
                             ? parse_timestamp_exact(text)
                             : std::nullopt;
      if (!exact || exact->timezone_aware) continue;
    }
    if (reader == OcelTimestampReader::kInstantNanoseconds) {
      const auto instant = parse_timestamp_exact(text);
      if (instant && (!instant->timezone_aware || instant->offset_minutes != 0))
        change.timestamp = utc_timestamp_text(instant->seconds, instant->nanoseconds);
      continue;
    }
    std::optional<std::int64_t> microseconds;
    bool aware = true;
    try {
      microseconds = iso_wall_microseconds(text);
      // read_ocel_json converts an "ocel:objectChanges" time to its UTC
      // instant ("2020-01-03T00:00:00+01:00" is 2020-01-02 23:00 UTC), while
      // its event times and every OCEL 2.0 reader keep the wall clock
      // (observed black-box). The offset is the one the native parser reads.
      if (reader == OcelTimestampReader::kIsoFormatOrFileOrder)
        if (const auto exact = parse_timestamp_exact(text);
            exact && exact->timezone_aware && exact->offset_minutes != 0)
          *microseconds -= static_cast<std::int64_t>(exact->offset_minutes) * 60 * 1000000;
    } catch (const std::invalid_argument&) {
      if (reader == OcelTimestampReader::kDateutil) {
        if (const auto lenient = dateutil_reading(text, true)) {
          microseconds = lenient->microseconds;
          aware = lenient->aware;
        } else if (certainly_not_a_date(text)) {
          throw std::invalid_argument("String does not contain a date: " + text);
        }
      }
    }
    if (!microseconds && standard && kept_texts && !ocel_frame::pandas_nat_time_text(text))
      change.raw_time = OcelRawTime::kStr;
    if (microseconds && !natively_stored(text, *microseconds, aware, truncates))
      change.timestamp = stored_timestamp_text(text, *microseconds, false, aware);
  }
  if (unknown) return;
  // pandas cannot order tz-naive values next to tz-aware ones (the message
  // the reference raises from sort_values).
  if (aware && naive)
    throw std::invalid_argument("'values' is not ordered, please explicitly specify the categories "
                                "order by passing in a categories argument.");
  // Relations follow their events' order even when the events already are
  // in order.
  if (!undated.empty() || !std::is_sorted(keys.begin(), keys.end())) {
    std::sort(keys.begin(), keys.end());  // no two alike: each has its place
    std::vector<OcelEvent> events;
    events.reserve(log.events.size());
    for (const auto& key : keys) events.push_back(std::move(log.events[std::get<2>(key)]));
    for (const auto index : undated) events.push_back(std::move(log.events[index]));
    log.events = std::move(events);
    keep_file_columns();
  }
  // Relations sort by their event's time, stably: events at one instant keep
  // their relations' order, which is the event order in the JSON, XML and
  // CSV files (relations nested in events) but the event_object row order
  // in SQLite (round BY, observed black-box). An undated event's relations
  // go after the dated ones, those of an unknown event last.
  ocel_ids::PlaceTable places(log.events.size());
  std::vector<std::size_t> instant_rank;  // by an event id's place; the first event of an id gives it
  instant_rank.reserve(log.events.size());
  const auto rank_event = [&](std::size_t index, std::size_t rank) {
    if (places.add(log.events[index].id) == instant_rank.size()) instant_rank.push_back(rank);
  };
  std::size_t ranks = 0;
  for (std::size_t index = 0; index < keys.size(); ++index) {
    if (index > 0 && (std::get<0>(keys[index]) != std::get<0>(keys[index - 1]) ||
                      std::get<1>(keys[index]) != std::get<1>(keys[index - 1])))
      ++ranks;
    rank_event(index, ranks);
  }
  const auto undated_rank = ranks + 1;
  for (std::size_t index = keys.size(); index < log.events.size(); ++index) rank_event(index, undated_rank);
  std::vector<std::size_t> relation_rank(log.relations.size());
  detail::in_parallel_parts(log.relations.size(), 50'000, [&](std::size_t begin, std::size_t end) {
    for (auto i = begin; i < end; ++i) {
      if (i != begin && log.relations[i - 1].event_id == log.relations[i].event_id) {
        relation_rank[i] = relation_rank[i - 1];
        continue;
      }
      const auto place = places.find(log.relations[i].event_id);
      relation_rank[i] = place == ocel_ids::kNoPlace ? undated_rank + 1 : instant_rank[place];
    }
  });
  if (std::is_sorted(relation_rank.begin(), relation_rank.end())) return;
  std::vector<std::pair<std::size_t, std::size_t>> relation_order;  // rank, relation
  relation_order.reserve(log.relations.size());
  for (std::size_t i = 0; i < log.relations.size(); ++i) relation_order.emplace_back(relation_rank[i], i);
  std::sort(relation_order.begin(), relation_order.end());
  std::vector<OcelRelation> relations;
  relations.reserve(log.relations.size());
  for (const auto& [rank, i] : relation_order) relations.push_back(std::move(log.relations[i]));
  log.relations = std::move(relations);
}

std::string ocel_limit_text(std::size_t bytes) {
  constexpr std::size_t mebibyte = 1024u * 1024u;
  if (bytes != 0 && bytes % mebibyte == 0)
    return std::to_string(bytes / mebibyte) + " MiB";
  return std::to_string(bytes) + " bytes";
}

std::optional<std::string> ocel_json_limit_violation(
    std::string_view json, const OcelJsonLimits& limits) {
  if (json.size() > limits.max_bytes)
    return "OCEL JSON file exceeds the " + ocel_limit_text(limits.max_bytes) +
           " OCEL limit";
  // Mirrors the parser's accounting: every value (not object keys) is a
  // node, its depth is the number of enclosing containers, and strings are
  // measured decoded.
  std::vector<char> containers;
  bool key_next = false;
  std::size_t nodes = 0;
  const auto hex = [&](std::size_t at, unsigned& code) {
    if (at + 4 > json.size()) return false;
    code = 0;
    for (std::size_t k = at; k < at + 4; ++k) {
      const char h = json[k];
      code <<= 4;
      if (h >= '0' && h <= '9') code += static_cast<unsigned>(h - '0');
      else if (h >= 'a' && h <= 'f') code += static_cast<unsigned>(h - 'a' + 10);
      else if (h >= 'A' && h <= 'F') code += static_cast<unsigned>(h - 'A' + 10);
      else return false;
    }
    return true;
  };
  for (std::size_t i = 0; i < json.size();) {
    const char c = json[i];
    if (c == ' ' || c == '\n' || c == '\r' || c == '\t' || c == ':') { ++i; continue; }
    if (c == ',') {
      key_next = !containers.empty() && containers.back() == '{';
      ++i;
      continue;
    }
    if (c == '}' || c == ']') {
      if (!containers.empty()) containers.pop_back();
      key_next = false;
      ++i;
      continue;
    }
    const bool key = key_next;
    key_next = false;
    if (!key) {
      if (containers.size() > limits.max_depth)
        return std::string("OCEL JSON nesting exceeds the depth limit of ") +
               std::to_string(limits.max_depth);
      if (++nodes > limits.max_nodes)
        return "OCEL JSON has more than " + std::to_string(limits.max_nodes) +
               " values, the OCEL node limit";
    }
    if (c == '"') {
      std::size_t decoded = 0;
      ++i;
      while (i < json.size() && json[i] != '"') {
        if (json[i] != '\\') { ++decoded; ++i; continue; }
        if (i + 1 < json.size() && json[i + 1] == 'u') {
          unsigned code = 0;
          if (!hex(i + 2, code)) { ++decoded; i += 2; continue; }
          i += 6;
          unsigned low = 0;
          if (code >= 0xd800 && code <= 0xdbff && i + 1 < json.size() &&
              json[i] == '\\' && json[i + 1] == 'u' && hex(i + 2, low)) {
            decoded += 4;
            i += 6;
          } else {
            decoded += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
          }
        } else {
          ++decoded;
          i += 2;
        }
      }
      ++i;
      if (decoded > limits.max_string_bytes)
        return "OCEL JSON has a string longer than " +
               ocel_limit_text(limits.max_string_bytes) +
               ", the OCEL string limit";
      continue;
    }
    if (c == '{') { containers.push_back('{'); key_next = true; ++i; continue; }
    if (c == '[') { containers.push_back('['); ++i; continue; }
    while (i < json.size()) {
      const char d = json[i];
      if (d == ' ' || d == '\n' || d == '\r' || d == '\t' || d == ',' ||
          d == ']' || d == '}' || d == ':' || d == '"' || d == '{' || d == '[')
        break;
      ++i;
    }
  }
  return std::nullopt;
}

Ocel parse_ocel_json(std::string_view json, const OcelJsonLimits& limits) {
  return parse_ocel_json_names(json,limits,false);
}
// Only a frame declared without any column counts: frames declared with
// other names for the id and type (exact call models) keep both.
void require_ocel_object_column(const Ocel& log, std::string_view column) {
  const auto& declared = log.table_columns.objects;
  if (declared && declared->empty())
    throw std::invalid_argument("KeyError: '" + std::string(column) + "'");
}

void require_ocel_object_columns(const Ocel& log) {
  const auto& declared = log.table_columns.objects;
  if (declared && declared->empty())
    throw std::invalid_argument(
        "KeyError: \"None of [Index(['ocel:oid', 'ocel:type'], dtype='str')] are in the [columns]\"");
}

bool ocel_relations_frame_degenerate(const Ocel& log) {
  const auto& declared = log.table_columns.relations;
  if (!declared) return false;
  for (const auto& name : *declared)
    if (name == "ocel:eid" || name == "ocel:oid" || name == "ocel:activity" ||
        name == "ocel:type" || name == "ocel:timestamp")
      return false;
  return true;
}

// Round FD: a relations frame declared with canonical columns alone that
// lacks one of the six (activity_type_matching's temporary column drops the
// one it names from the result's relations, observed black-box) fails where
// the reference reads that column, as a degenerate frame does (which keeps
// its own rules: ocel_relations_frame_degenerate).
bool ocel_relation_column_dropped(const Ocel& log, std::string_view column) {
  const auto& declared = log.table_columns.relations;
  if (!declared || ocel_relations_frame_degenerate(log)) return false;
  const auto canonical = [](std::string_view name) {
    return name == "ocel:eid" || name == "ocel:oid" || name == "ocel:activity" || name == "ocel:type" ||
           name == "ocel:timestamp" || name == "ocel:qualifier";
  };
  if (!canonical(column) || declared->empty()) return false;
  if (!std::all_of(declared->begin(), declared->end(), [&](const std::string& name) { return canonical(name); }))
    return false;
  return std::find(declared->begin(), declared->end(), column) == declared->end();
}

void require_ocel_relation_column(const Ocel& log, std::string_view column) {
  if (!ocel_relations_frame_degenerate(log)) {
    if (ocel_relation_column_dropped(log, column))
      throw std::invalid_argument("KeyError: '" + std::string(column) + "'");
    return;
  }
  const auto& declared = *log.table_columns.relations;
  if (std::find(declared.begin(), declared.end(), column) == declared.end())
    throw std::invalid_argument("KeyError: '" + std::string(column) + "'");
}

void require_ocel_relation_column_found(const Ocel& log, std::string_view column) {
  try {
    require_ocel_relation_column(log, column);
  } catch (const std::invalid_argument&) {
    throw std::invalid_argument("KeyError: 'Column not found: " + std::string(column) + "'");
  }
}

void require_ocel_relation_column_kept(const Ocel& log, std::string_view column, bool groupby) {
  if (ocel_relation_column_dropped(log, column))
    throw std::invalid_argument("KeyError: '" + std::string(groupby ? "Column not found: " : "") +
                                std::string(column) + "'");
}

void restore_ocel_relation_qualifier(Ocel& log) {
  if (!ocel_relation_column_dropped(log, "ocel:qualifier")) return;
  auto& declared = *log.table_columns.relations;
  declared.emplace_back("ocel:qualifier");
  const std::set<std::string> six = {"ocel:eid", "ocel:activity", "ocel:timestamp",
                                     "ocel:oid", "ocel:type", "ocel:qualifier"};
  if (std::set<std::string>(declared.begin(), declared.end()) == six) log.table_columns.relations.reset();
}

bool ocel_events_frame_columnless(const Ocel& log) {
  return log.table_columns.events && log.table_columns.events->empty();
}

void require_ocel_event_column(const Ocel& log, std::string_view column) {
  if (ocel_events_frame_columnless(log))
    throw std::invalid_argument("KeyError: '" + std::string(column) + "'");
}

void mark_ocel_relation_free_frames(Ocel& log, bool columnless_entities) {
  if (!log.relations.empty()) return;
  log.table_columns.relations = std::vector<std::string>{"ocel:qualifier"};
  if (columnless_entities && log.events.empty() && log.objects.empty()) {
    log.table_columns.events.emplace();
    log.table_columns.objects.emplace();
  }
}

Ocel parse_ocel_json_literal_names(std::string_view json, const OcelJsonLimits& limits) {
  return parse_ocel_json_names(json,limits,true);
}
Ocel detail::parse_ocel_json_to_keep(std::string_view json, const OcelJsonLimits& limits, bool literal_names) {
  bool scattered = true;
  auto log = parse_ocel_json_names(json, limits, literal_names, &scattered);
  if (scattered) settle_ocel(log);
  return log;
}

std::string serialize_ocel_json(const Ocel& input, OcelJsonFormat format,
                                bool transport_markers) {
  // Round EH: a user's file leaves out events and objects without relations.
  std::optional<Ocel> written;
  const Ocel& log = transport_markers ? input : ocel_written_entries(input, written);
  std::ostringstream out;
  // Marks a log that holds events or objects without an event-object
  // relation, so parse_ocel_json keeps them instead of dropping them as the
  // reference file readers do.
  // Round DT: a log without relations travels with its frame type, so a
  // route reads an empty filter result as the in-memory log it was rather
  // than as a file without events (see Ocel::untyped_relations).
  // Round EW: typed qualifiers (OcelQualifierKind) travel as JSON numbers
  // and (round EX) bools; round EX: the OCEL 2.0 transport (an OCEL SQLite
  // import's open source view) says so too, which EW left out (its
  // qualifiers then failed every route).
  const auto write_typed_qualifiers = [&] {
    if (std::any_of(log.relations.begin(), log.relations.end(),
                    [](const OcelRelation& relation) { return relation.qualifier_kind != OcelQualifierKind::kStr; }) ||
        std::any_of(log.o2o.begin(), log.o2o.end(),
                    [](const OcelO2oRelation& relation) { return relation.qualifier_kind != OcelQualifierKind::kStr; }))
      out << ",\"minera:typedQualifiers\":true";
  };
  // Round EZ: the keys of each event's and object's values the reference
  // keeps as texts under a date declaration (OcelAttribute::text), by id,
  // in either form.
  // The OCEL 2.0 form, whose reader converts the declared dates, marks
  // every other text under a date declaration that its reader would
  // convert too (see the type table below), so it reads back as written.
  const auto write_text_values = [&](bool standard_form) {
    const auto kept = [&](const OcelAttribute& attribute, const OcelTypeCatalog& catalog, const std::string& owner) {
      if (attribute.text) return true;
      if (!standard_form || !std::holds_alternative<std::string>(attribute.value) ||
          !ocel_frame::declared_date(catalog, owner, attribute.key) ||
          ocel_frame::reference_date_value(catalog, owner, attribute))
        return false;
      OcelValue converted = attribute.value;
      try {
        convert_ocel_date_value(converted, OcelTimestampReader::kIsoFormatOrFileOrder);
      } catch (const std::exception&) {
        return true;
      }
      return converted != attribute.value;
    };
    const auto marked = [&](const std::vector<OcelAttribute>& attributes, const OcelTypeCatalog& catalog,
                            const std::string& owner) {
      return std::any_of(attributes.begin(), attributes.end(),
                         [&](const OcelAttribute& attribute) { return kept(attribute, catalog, owner); });
    };
    const bool events_marked = std::any_of(log.events.begin(), log.events.end(), [&](const OcelEvent& event) {
      return marked(event.attributes, log.event_type_attributes, event.activity);
    });
    const bool objects_marked = std::any_of(log.objects.begin(), log.objects.end(), [&](const OcelObject& object) {
      return marked(object.attributes, log.object_type_attributes, object.type);
    });
    if (!events_marked && !objects_marked) return;
    const auto write_scope = [&](const char* name, const auto& rows, const OcelTypeCatalog& catalog,
                                 const auto& owner_of) {
      out << '"' << name << "\":{";
      std::set<std::string> written;
      bool first_row = true;
      for (const auto& row : rows) {
        const std::string& owner = owner_of(row);
        if (!marked(row.attributes, catalog, owner) || !written.insert(row.id).second) continue;
        if (!first_row) out << ',';
        first_row = false;
        write_string(out, row.id);
        out << ":[";
        bool first_key = true;
        for (const auto& attribute : row.attributes) {
          if (!kept(attribute, catalog, owner)) continue;
          if (!first_key) out << ',';
          first_key = false;
          write_string(out, attribute.key);
        }
        out << ']';
      }
      out << '}';
    };
    out << ",\"minera:textValues\":{";
    write_scope("events", log.events, log.event_type_attributes,
                [](const OcelEvent& event) -> const std::string& { return event.activity; });
    out << ',';
    write_scope("objects", log.objects, log.object_type_attributes,
                [](const OcelObject& object) -> const std::string& { return object.type; });
    out << '}';
  };
  const auto write_untyped_relations = [&] {
    if (log.relations.empty())
      out << ",\"minera:untypedRelations\":" << (log.untyped_relations ? "true" : "false");
    // Round EO: see Ocel::untyped_o2o.
    if (log.o2o.empty()) out << ",\"minera:untypedO2o\":" << (log.untyped_o2o ? "true" : "false");
    // Round EY: a qualifier column's dtype that its rows do not show (see
    // Ocel::relation_qualifier_dtype).
    const auto relations_dtype = log.relation_qualifier_dtype &&
                                         *log.relation_qualifier_dtype != ocel_qualifier_dtype(log.relations, std::nullopt)
                                     ? ocel_qualifier_dtype_name(*log.relation_qualifier_dtype)
                                     : nullptr;
    const auto o2o_dtype = log.o2o_qualifier_dtype &&
                                   *log.o2o_qualifier_dtype != ocel_qualifier_dtype(log.o2o, std::nullopt)
                               ? ocel_qualifier_dtype_name(*log.o2o_qualifier_dtype)
                               : nullptr;
    if (relations_dtype || o2o_dtype) {
      out << ",\"minera:qualifierDtypes\":{";
      if (relations_dtype) out << "\"relations\":\"" << relations_dtype << '"';
      if (o2o_dtype) out << (relations_dtype ? "," : "") << "\"o2o\":\"" << o2o_dtype << '"';
      out << '}';
    }
  };
  // Round DU: a log whose reference events frame is naive travels with its
  // resolution and its texts (see Ocel::naive_event_time_unit).
  const auto write_naive_event_times = [&] {
    // Round EH: see Ocel::none_event_times.
    if (log.none_event_times) out << ",\"minera:noneEventTimes\":true";
    // Round FK: see Ocel::nanosecond_event_times.
    if (log.nanosecond_event_times && log.naive_event_time_unit.empty())
      out << ",\"minera:nanosecondEventTimes\":true";
    if (log.naive_event_time_unit.empty()) return;
    out << ",\"minera:naiveEventTimes\":";
    write_string(out, log.naive_event_time_unit);
  };
  // Round EM: the frames' hints (Ocel::event_frame_hint, OcelFrameHint):
  // "minera:frameHints": {"events": {"columns": [...], "dropped": [[key,
  // kinds, present], ...], "rows": n}, "objects": ..., "changes": ...}.
  const auto write_frame_hints = [&] {
    const auto bare = [](const OcelFrameHint& hint) { return hint.empty() && !hint.str_columns; };
    if (bare(log.event_frame_hint) && bare(log.object_frame_hint) && bare(log.change_frame_hint)) return;
    out << ",\"minera:frameHints\":{";
    bool first = true;
    const auto write = [&](const char* name, const OcelFrameHint& hint) {
      if (bare(hint)) return;
      if (!first) out << ',';
      first = false;
      write_string(out, name);
      out << ":{\"columns\":[";
      for (std::size_t i = 0; i < hint.columns.size(); ++i) {
        if (i) out << ',';
        write_string(out, hint.columns[i]);
      }
      out << "],\"dropped\":[";
      for (std::size_t i = 0; i < hint.dropped.size(); ++i) {
        if (i) out << ',';
        out << '[';
        write_string(out, hint.dropped[i].key);
        out << ',' << static_cast<unsigned>(hint.dropped[i].kinds) << ',' << hint.dropped[i].present;
        if (hint.dropped[i].nulls != 0) out << ',' << hint.dropped[i].nulls;
        out << ']';
      }
      out << "],\"rows\":" << hint.dropped_rows;
      if (hint.field_at && hint.time_at) out << ",\"field\":" << *hint.field_at << ",\"time\":" << *hint.time_at;
      if (!hint.reserved.empty()) {
        out << ",\"reserved\":[";
        for (std::size_t i = 0; i < hint.reserved.size(); ++i) {
          if (i != 0) out << ',';
          out << '[';
          write_string(out, hint.reserved[i].first);
          out << ',';
          if (hint.reserved[i].second == kOcelHintEnd) out << "-1";
          else out << hint.reserved[i].second;
          out << ']';
        }
        out << ']';
      }
      if (hint.str_columns) out << ",\"strColumns\":true";
      out << '}';
    };
    write("events", log.event_frame_hint);
    write("objects", log.object_frame_hint);
    write("changes", log.change_frame_hint);
    out << '}';
  };
  // A download spells a naive event time as both reference JSON writers do,
  // the wall clock with "Z" (black-box, round DU), the fraction kept as for
  // an aware time (declared); the transport keeps the text.
  // Round EP: so does a time of a log whose event times share one non-zero
  // offset (an OCEL CSV read, datetime64[us, UTC+02:00]): both writers
  // print its wall clock with "Z" (black-box, bank b57: `14:00:00+02:00`
  // is `2024-02-01T14:00:00Z`), formerly declared.
  const auto shared_event_offset = [&]() -> std::optional<std::int32_t> {
    if (transport_markers) return std::nullopt;
    std::vector<std::string_view> texts;
    texts.reserve(log.events.size());
    for (const auto& event : log.events)
      if (event.raw_time == OcelRawTime::kNone) texts.emplace_back(event.timestamp);
    return ocel_frame::shared_nonzero_offset(texts);
  }();
  const auto event_time = [&](const std::string& text) -> std::string {
    if (transport_markers) return text;
    const auto exact = parse_timestamp_exact(text);
    if (!exact) return text;
    if (exact->timezone_aware) {
      if (!shared_event_offset) return text;
      return ocel_frame::offset_timestamp_text(text, 'T', shared_event_offset, std::string_view("Z"));
    }
    return utc_timestamp_text(exact->seconds, exact->nanoseconds, "Z");
  };
  const auto write_keep_unrelated = [&] {
    const ocel_ids::Relations ids(log);
    std::vector<char> related_events(ids.events.size()), related_objects(ids.objects.size());
    for (std::size_t i = 0; i < log.relations.size(); ++i) {
      if (ids.event_of[i] != ocel_ids::kNoPlace) related_events[ids.event_of[i]] = 1;
      if (ids.object_of[i] != ocel_ids::kNoPlace) related_objects[ids.object_of[i]] = 1;
    }
    const auto any_without = [](const std::vector<char>& flags) {
      return std::find(flags.begin(), flags.end(), 0) != flags.end();
    };
    const bool unrelated = any_without(related_events) || any_without(related_objects);
    if (unrelated) out << ",\"minera:keepUnrelated\":true";
  };
  // Marks a log whose event times all share one non-zero offset (an OCEL
  // CSV import), so parse_ocel_json keeps those texts as written instead of
  // the wall clock stamped UTC that read_ocel_json stores: the XML and SQLite
  // writers print that offset as the reference does for such a log, also
  // after the log passed between routes as this JSON.
  const auto write_event_time_offset = [&] {
    std::optional<std::int32_t> offset;
    for (const auto& event : log.events) {
      // Round EH: a NaT time keeps the column's offset (pandas keeps the
      // dtype); the transport keeps its empty text.
      if (ocel_frame::nat_time_text(event.timestamp)) continue;
      const auto parsed = parse_timestamp_exact(event.timestamp);
      if (!parsed || !parsed->timezone_aware || parsed->offset_minutes == 0 ||
          (offset && *offset != parsed->offset_minutes))
        return;
      offset = parsed->offset_minutes;
    }
    if (offset) out << ",\"minera:eventTimeOffset\":true";
  };
  // Marks a log whose event or object-change times hold digits past the
  // microsecond (the SQLite and CSV readers keep nanoseconds), so
  // parse_ocel_json keeps them instead of the microseconds read_ocel_json
  // keeps: routes pass OCELs to each other as this JSON.
  const auto write_nanoseconds = [&] {
    const auto fine = [](const std::string& text) {
      const auto parsed = parse_timestamp_exact(text);
      return parsed && parsed->nanoseconds % 1000 != 0;
    };
    const bool any =
        std::any_of(log.events.begin(), log.events.end(), [&](const auto& event) { return fine(event.timestamp); }) ||
        std::any_of(log.object_changes.begin(), log.object_changes.end(),
                    [&](const auto& change) { return fine(change.timestamp); });
    if (any) out << ",\"minera:nanoseconds\":true";
  };
  const auto write_table_columns = [&] {
    const auto& columns = log.table_columns;
    if (!columns.events && !columns.objects && !columns.relations) return;
    out << ",\"minera:tableColumns\":{";
    bool first = true;
    const auto write = [&](const char* name,
                            const std::optional<std::vector<std::string>>& values) {
      if (!values) return;
      if (!first) out << ',';
      first = false;
      write_string(out, name);
      out << ":[";
      for (std::size_t i = 0; i < values->size(); ++i) {
        if (i) out << ',';
        write_string(out, (*values)[i]);
      }
      out << ']';
    };
    write("events", columns.events);
    write("objects", columns.objects);
    write("relations", columns.relations);
    out << '}';
  };
  // Events, objects, attributes and relations in log order, as the reference
  // writers emit their frames: a reader then rebuilds the same row and column
  // order (readers keep file order; the timestamp sort is stable).
  std::vector<const OcelEvent*> events;
  for (const auto& event : log.events) events.push_back(&event);
  std::vector<const OcelObject*> objects;
  for (const auto& object : log.objects) objects.push_back(&object);

  // Relations and O2O links indexed once by their event / source id, in log
  // order, so serialising stays linear in the log size.
  // Each object's changes in log order, so no object rescans every change.
  std::optional<ocel_rows::RowsById<OcelRelation>> relation_index;
  std::optional<ocel_rows::RowsById<OcelO2oRelation>> o2o_index;
  std::optional<ocel_rows::RowsById<OcelObjectChange>> change_index;
  detail::in_parallel_tasks(3, log.relations.size() + log.o2o.size() + log.object_changes.size(), 50'000, [&](std::size_t i) {
    if (i == 0)
      relation_index.emplace(log.relations, [](const OcelRelation& relation) -> std::string_view { return relation.event_id; });
    else if (i == 1)
      o2o_index.emplace(log.o2o, [](const OcelO2oRelation& relation) -> std::string_view { return relation.source_id; });
    else
      change_index.emplace(log.object_changes, [](const OcelObjectChange& change) -> std::string_view { return change.object_id; });
  });
  const auto& relations_by_event = *relation_index;
  const auto& o2o_by_source = *o2o_index;
  const auto& changes_by_object = *change_index;
  // "minera:relationOrder" and "minera:objectChangeOrder" (see
  // parse_ocel_json_names): written when the log order of the relations, or
  // of the changes a reader takes back, is not the order the document nests
  // them in.
  const auto write_order_markers = [&](bool standard) {
    // Whether the rows nested under `owners` are all of `rows`, in their order; mostly they are (round PV).
    const auto in_order = [](const auto& owners, const auto& rows, const auto& rows_of) {
      std::size_t next = 0;
      for (const auto* owner : owners)
        for (const auto* row : rows_of.of(owner->id))
          if (next == rows.size() || row != &rows[next++]) return false;
      return next == rows.size();
    };
    const auto write_order = [&](const char* name, const auto& owners, const auto& rows, const auto& rows_of,
                                 const auto& id_of) {
      if (in_order(owners, rows, rows_of)) return;
      std::unordered_set<std::string_view> written_owners;
      std::vector<decltype(rows.data())> nested, logged;
      for (const auto* owner : owners) {
        written_owners.insert(owner->id);
        const auto own = rows_of.of(owner->id);
        nested.insert(nested.end(), own.begin(), own.end());
      }
      for (const auto& row : rows)
        if (written_owners.contains(id_of(row))) logged.push_back(&row);
      if (nested == logged) return;
      out << ",\"" << name << "\":[";
      for (std::size_t index = 0; index < logged.size(); ++index) {
        if (index) out << ',';
        write_string(out, id_of(*logged[index]));
      }
      out << ']';
    };
    write_order("minera:relationOrder", events, log.relations, relations_by_event,
                [](const OcelRelation& relation) -> const std::string& { return relation.event_id; });
    // An event related to one object more than once keeps every relation
    // (the reference readers would keep one).
    std::atomic<bool> repeated{false};
    detail::in_parallel_parts(events.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      std::unordered_set<std::string_view> seen;
      for (auto i = begin; i < end && !repeated; ++i) {
        const auto rows = relations_by_event.of(events[i]->id);
        constexpr std::size_t kComparedInPlace = 16;
        if (rows.size() <= kComparedInPlace) {
          for (std::size_t a = 1; a < rows.size(); ++a)
            for (std::size_t b = 0; b < a; ++b)
              if (rows[a]->object_id == rows[b]->object_id) repeated = true;
          continue;
        }
        seen.clear();
        for (const auto* relation : rows)
          if (!seen.insert(relation->object_id).second) repeated = true;
      }
    });
    if (repeated) out << ",\"minera:repeatedRelations\":true";
    write_order("minera:o2oOrder", objects, log.o2o, o2o_by_source,
                [](const OcelO2oRelation& relation) -> const std::string& { return relation.source_id; });
    if (!standard) return;  // the classic form lists changes in log order
    // The changes the OCEL 2.0 reader takes back, in its order: per object,
    // per attribute name in first appearance (static values first), the
    // entries after the name's first one (a name without a static value
    // reads its first change as the static value).
    std::vector<const OcelObjectChange*> read_back;
    if (log.object_changes.empty()) return;
    for (const auto* object : objects) {
      if (changes_by_object.of(object->id).empty()) continue;
      std::vector<std::string_view> names;
      std::unordered_map<std::string_view, std::vector<const OcelObjectChange*>> groups;
      std::unordered_set<std::string_view> with_static;
      for (const auto& attribute : object->attributes) {
        if (reference_drops_attribute(attribute.key)) continue;
        if (groups.try_emplace(attribute.key).second) names.push_back(attribute.key);
        with_static.insert(attribute.key);
      }
      const auto changes = changes_by_object.of(object->id);
      // Round ES: a change of an "ocel:"-prefixed field is written (its
      // static value is not), so the reader takes its first change back as
      // the static value.
      for (const auto* change : changes) {
        if (groups.try_emplace(change->field).second) names.push_back(change->field);
        groups[change->field].push_back(change);
      }
      for (const auto name : names) {
        const auto& group = groups[name];
        const std::size_t skip = with_static.contains(name) ? 0 : 1;
        for (std::size_t index = skip; index < group.size(); ++index) read_back.push_back(group[index]);
      }
    }
    std::unordered_set<const OcelObjectChange*> kept(read_back.begin(), read_back.end());
    std::vector<const OcelObjectChange*> logged_changes;
    for (const auto& change : log.object_changes)
      if (kept.contains(&change)) logged_changes.push_back(&change);
    if (logged_changes == read_back) return;
    out << ",\"minera:objectChangeOrder\":[";
    for (std::size_t index = 0; index < logged_changes.size(); ++index) {
      if (index) out << ',';
      out << '[';
      write_string(out, logged_changes[index]->object_id);
      out << ',';
      write_string(out, logged_changes[index]->field);
      out << ']';
    }
    out << ']';
  };
  // The frames the reference prints its cells from (write_frame_value).
  // Round EK: date values count as datetimes (a date column next to other
  // values is an object column, see write_frame_value).
  ocel_frame::Columns event_frame, object_frame, change_frame;
  std::unordered_map<std::string_view, std::string_view> object_type_of;
  if (std::any_of(log.object_changes.begin(), log.object_changes.end(),
                  [](const OcelObjectChange& change) { return change.object_type.empty(); }))
    for (const auto& object : log.objects) object_type_of.emplace(object.id, object.type);
  const auto change_owner = [&](const OcelObjectChange& change) -> std::string {
    if (!change.object_type.empty()) return change.object_type;
    const auto found = object_type_of.find(change.object_id);
    return found == object_type_of.end() ? std::string() : std::string(found->second);
  };
  const auto change_date = [&](const OcelObjectChange& change) {
    return ocel_frame::reference_date_value(log.object_type_attributes, change_owner(change), change);
  };
  // Round FA: the changes a transport marks (OcelObjectChange::text); the
  // OCEL 2.0 form also marks every other text under a date declaration its
  // reader would convert (as write_text_values marks values).
  const auto change_text_mark = [&](const OcelObjectChange& change, bool standard_form) {
    if (change.text) return true;
    if (!standard_form || !std::holds_alternative<std::string>(change.value)) return false;
    const auto owner = change_owner(change);
    if (!ocel_frame::declared_date(log.object_type_attributes, owner, change.field) ||
        ocel_frame::reference_date_value(log.object_type_attributes, owner, change))
      return false;
    OcelValue converted = change.value;
    try {
      convert_ocel_date_value(converted, OcelTimestampReader::kIsoFormatOrFileOrder, true);
    } catch (const std::exception&) {
      return true;
    }
    return converted != change.value;
  };
  const auto write_text_changes = [&](bool standard_form) {
    if (std::any_of(log.object_changes.begin(), log.object_changes.end(),
                    [&](const OcelObjectChange& change) { return change_text_mark(change, standard_form); }))
      out << ",\"minera:textChanges\":true";
  };
  {
    // Round EM: with the rows the reader or writer dropped (OcelFrameHint).
    event_frame = ocel_frame::event_frame(log, true);
    object_frame = ocel_frame::object_frame(log, true);
    change_frame.seed(log.change_frame_hint);
    for (const auto& change : log.object_changes) {
      change_frame.add_rows(1);
      change_frame.observe_change(change, log.object_type_attributes, change_owner(change));
    }
  }
  // Round EK: a download prints an object change's time as the reference
  // writers print the changes frame's datetime64 column, its isoformat
  // ("+00:00"); the transport keeps the text.
  const auto change_time = [&](const std::string& text) -> std::string {
    if (transport_markers || nat_change_time(text)) return text;
    return ocel_frame::utc_timestamp_text(text, 'T', "+00:00");
  };
  // Round EK: a download prints a row as the reference frame holds it:
  // attributes in the frame's column order, null cells left out (observed
  // black-box); the transport keeps the attributes as they are.
  const auto row_of = [&](const std::vector<OcelAttribute>& attrs, const ocel_frame::Columns& frame) {
    if (!transport_markers) return ocel_frame::frame_row(attrs, frame);
    std::vector<const OcelAttribute*> row;
    for (const auto& attribute : attrs) row.push_back(&attribute);
    return row;
  };
  const auto write_standard_attributes = [&](std::ostringstream& out, const std::vector<OcelAttribute>& attrs, const std::string& owner) {
    out << '[';
    bool first = true;
    for (const auto* attribute : row_of(attrs, event_frame)) {
      if (reference_drops_attribute(attribute->key)) continue;
      if (!first) out << ',';
      first = false;
      out << "{\"name\":";
      write_string(out, attribute->key);
      out << ",\"value\":";
      write_frame_value(out, attribute->value, event_frame.printed_dtype(attribute->key),
                        ocel_frame::reference_date_value(log.event_type_attributes, owner, *attribute));
      out << '}';
    }
    out << ']';
  };
  const auto write_standard_o2o = [&](std::ostringstream& out, std::string_view source) {
    out << '[';
    bool first = true;
    for (const auto* relation : o2o_by_source.of(source)) {
      if (!first) out << ',';
      first = false;
      out << "{\"objectId\":";
      write_string(out, relation->target_id);
      out << ",\"qualifier\":";
      write_qualifier(out, relation->qualifier, relation->qualifier_kind);
      out << '}';
    }
    out << ']';
  };

  if (format == OcelJsonFormat::kStandard) {
    // Round EG: write_ocel2_json raises on a NaT event time (an OCEL 2.0
    // SQLite '' or NULL time; observed black-box). A download does too; the
    // open source view of a route keeps the empty time.
    if (!transport_markers)
      for (const auto* event : events)
        if (ocel_raw_time_missing(event->raw_time) ||
            (event->raw_time == OcelRawTime::kNone && ocel_frame::nat_time_text(event->timestamp)))
          throw std::invalid_argument("KeyError: 'ocel:timestamp'");
    // Round EJ: and on a NaT change time (an OCEL 2.0 JSON change without a
    // time; observed black-box). Round ET: only of a change it writes, so
    // not of one whose value is missing (NaN, or a field without a column;
    // observed black-box, probe et t4 nat.py, fuzz file h87_0028).
    if (!transport_markers)
      for (const auto& change : log.object_changes) {
        if (std::holds_alternative<std::nullptr_t>(change.value)) continue;
        if (ocel_raw_time_missing(change.raw_time) ||
            (change.raw_time == OcelRawTime::kNone && nat_change_time(change.timestamp)))
          throw std::invalid_argument("KeyError: 'ocel:timestamp'");
      }
    StandardTypeTable object_types;
    StandardTypeTable event_types;
    collect_standard_types(log, object_types, event_types, transport_markers);
    // Round EZ: the transport keeps a date declaration where the values
    // type the column otherwise (dates next to texts, which then carry
    // "minera:textValues"), so the dates read back as dates.
    if (transport_markers) {
      const auto keep_dates = [](StandardTypeTable& table, const OcelTypeCatalog& catalog) {
        for (auto& [owner, declarations] : table)
          for (auto& [name, declared] : declarations) {
            std::string lowered = declared;
            for (auto& ch : lowered) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            const bool date_type = lowered.find("date") != std::string::npos || lowered.find("time") != std::string::npos;
            if (!date_type && ocel_frame::declared_date(catalog, owner, name)) declared = catalog.at(owner).at(name);
          }
      };
      keep_dates(object_types, log.object_type_attributes);
      keep_dates(event_types, log.event_type_attributes);
    }
    out << "{\"ocelVersion\":\"2.0\",\"objectTypes\":";
    write_standard_type_table(out, object_types);
    out << ",\"eventTypes\":";
    write_standard_type_table(out, event_types);
    out << ",\"events\":[";
    ocel_rows::write_rows(out, events.size(), [&](std::ostringstream& out, std::size_t row) {
      const auto* event = events[row];
      if (row != 0) out << ',';
      out << "{\"id\":";
      write_string(out, event->id);
      out << ",\"type\":";
      write_string(out, event->activity);
      out << ",\"time\":";
      // Round EL: a raw time as its Python value (observed black-box).
      if (event->raw_time != OcelRawTime::kNone) write_raw_time(out, event->raw_time, event->timestamp);
      else write_string(out, event_time(event->timestamp));
      out << ",\"attributes\":";
      write_standard_attributes(out, event->attributes, event->activity);
      out << ",\"relationships\":[";
      bool relation_first = true;
      for (const auto* relation : relations_by_event.of(event->id)) {
        if (!relation_first) out << ',';
        relation_first = false;
        out << "{\"objectId\":";
        write_string(out, relation->object_id);
        out << ",\"qualifier\":";
        write_qualifier(out, relation->qualifier, relation->qualifier_kind);
        out << '}';
      }
      out << "]}";
    });
    out << "],\"objects\":[";
    ocel_rows::write_rows(out, objects.size(), [&](std::ostringstream& out, std::size_t row) {
      const auto* object = objects[row];
      if (row != 0) out << ',';
      out << "{\"id\":";
      write_string(out, object->id);
      out << ",\"type\":";
      write_string(out, object->type);
      out << ",\"attributes\":[";
      bool attribute_first = true;
      std::vector<const OcelAttribute*> static_attributes;
      for (const auto* attribute : row_of(object->attributes, object_frame))
        if (!reference_drops_attribute(attribute->key)) static_attributes.push_back(attribute);
      for (const auto* attribute : static_attributes) {
        if (!attribute_first) out << ',';
        attribute_first = false;
        out << "{\"name\":";
        write_string(out, attribute->key);
        out << ",\"time\":\"1970-01-01T00:00:00Z\"";
        out << ",\"value\":";
        write_frame_value(out, attribute->value, object_frame.printed_dtype(attribute->key),
                          ocel_frame::reference_date_value(log.object_type_attributes, object->type, *attribute));
        out << '}';
      }
      const auto changes = changes_by_object.of(object->id);
      // Round EJ: in log order, as write_ocel2_json writes an object's
      // changes (observed black-box: not sorted by time).
      // A field without a static value gets no base entry: write_ocel2_json
      // writes only its changes (observed black-box), and a reader takes
      // the first change as the base, as pm4py reads its own export.
      // Round ES: write_ocel2_json drops an "ocel:"-prefixed column of the
      // objects frame but writes the changes of such a field (observed
      // black-box, probe es x3).
      for (const auto* change : changes) {
        // Round EK: write_ocel2_json leaves out a change whose value is
        // null (observed black-box); the transport keeps it.
        if (!transport_markers && std::holds_alternative<std::nullptr_t>(change->value)) continue;
        if (!attribute_first) out << ',';
        attribute_first = false;
        out << "{\"name\":";
        write_string(out, change->field);
        out << ",\"value\":";
        // Round EK: a change's datetime prints its isoformat (the reference
        // writes the changes frame's values so, observed black-box).
        write_frame_value(out, change->value,
                          change_date(*change) ? ocel_frame::Dtype::kObject : change_frame.dtype(change->field),
                          change_date(*change));
        out << ",\"time\":";
        if (change->raw_time != OcelRawTime::kNone) write_raw_time(out, change->raw_time, change->timestamp);
        else write_string(out, change_time(change->timestamp));
        if (transport_markers && change_text_mark(*change, true)) out << ",\"minera:text\":true";
        out << '}';
      }
      out << "],\"relationships\":";
      write_standard_o2o(out, object->id);
      out << '}';
    });
    out << ']';
    if (!log.e2e.empty()) {
      out << ",\"eventRelationships\":";
      write_e2e(out, log, true);
    }
    // The reference writers' own globals (scope defaults, computed log
    // scope) are left out: read_ocel2_json declares empty scopes, so the
    // OCEL 1.0 writers then write them empty, as the reference does.
    if (std::any_of(log.globals.begin(), log.globals.end(), [](const auto& global) {
          return !ocel_reference_generated_global(global.first, global.second);
        })) {
      out << ",\"globals\":{";
      bool first = true;
      for (const auto& [key, value] : log.globals) {
        if (ocel_reference_generated_global(key, value)) continue;
        if (!first) out << ',';
        first = false;
        write_string(out, key);
        out << ':';
        write_value(out, value);
      }
      out << '}';
    }
    write_table_columns();
    write_keep_unrelated();
    // The OCEL 2.0 transport (the frontend's opened OCEL SQLite, split and
    // enriched logs) keeps times past the microsecond too (round BB).
    if (transport_markers) {
      write_untyped_relations();
      write_typed_qualifiers();
      write_text_values(true);
      write_text_changes(true);
      write_naive_event_times();
      write_frame_hints();
      write_nanoseconds();
      write_order_markers(true);
    }
    out << '}';
    return std::move(out).str();
  }

  OcelTypeCatalog classic_object_types;
  OcelTypeCatalog classic_event_types;
  collect_classic_types(log, classic_object_types, classic_event_types);
  // Round EK: a download's type catalogs are write_ocel_json's, typed by
  // what each type's rows hold as write_ocel2_json types them (observed
  // black-box); the transport keeps the declared catalogs.
  if (!transport_markers) {
    StandardTypeTable object_table, event_table;
    collect_standard_types(log, object_table, event_table);
    const auto to_catalog = [](const StandardTypeTable& table) {
      OcelTypeCatalog catalog;
      for (const auto& [owner, declarations] : table) {
        auto& attributes = catalog[owner];
        for (const auto& [name, type] : declarations) attributes.emplace(name, type);
      }
      return catalog;
    };
    classic_object_types = to_catalog(object_table);
    classic_event_types = to_catalog(event_table);
  }
  ocel_frame::Columns classic_event_frame, classic_object_frame;
  if (!transport_markers) {
    // Round EM: with the rows the reader or writer dropped (OcelFrameHint).
    classic_event_frame = ocel_frame::event_frame(log, true);
    classic_object_frame = ocel_frame::object_frame(log, true);
  }

  out << "{\"ocel:events\":{";
  ocel_rows::write_rows(out, events.size(), [&](std::ostringstream& out, std::size_t row) {
    const auto* event = events[row];
    if (row != 0) out << ',';
    write_string(out, event->id);
    out << ":{\"ocel:activity\":";
    write_string(out, event->activity);
    // Round EG: write_ocel_json leaves a NaT time out of the event entry
    // (observed black-box), so a download does; the transport keeps it.
    if (transport_markers && event->raw_time != OcelRawTime::kNone) {
      out << ",\"ocel:timestamp\":";
      write_string(out, event->timestamp);
      out << ",\"minera:rawTime\":\"" << raw_time_name(event->raw_time) << '"';
    } else if (event->raw_time != OcelRawTime::kNone) {
      // Round EL: write_ocel_json writes a raw time as its Python value, a
      // number as a JSON number, and leaves NaN out (observed black-box).
      if (!ocel_raw_time_missing(event->raw_time)) {
        out << ",\"ocel:timestamp\":";
        write_raw_time(out, event->raw_time, event->timestamp);
      }
    } else if (transport_markers || !ocel_frame::nat_time_text(event->timestamp)) {
      out << ",\"ocel:timestamp\":";
      write_string(out, event_time(event->timestamp));
    }
    if (!transport_markers)
      write_frame_entries(out, event->attributes, classic_event_frame, log.event_type_attributes, event->activity, true);
    const auto relations = relations_by_event.of(event->id);
    out << ",\"ocel:omap\":[";
    bool relation_first = true;
    for (const auto* relation : relations) {
      if (!relation_first) out << ',';
      relation_first = false;
      write_string(out, relation->object_id);
    }
    out << "],\"ocel:typedOmap\":[";
    relation_first = true;
    for (const auto* relation : relations) {
      if (!relation_first) out << ',';
      relation_first = false;
      out << "{\"ocel:oid\":";
      write_string(out, relation->object_id);
      out << ",\"ocel:qualifier\":";
      write_qualifier(out, relation->qualifier, relation->qualifier_kind);
      out << '}';
    }
    out << "],\"ocel:vmap\":";
    if (transport_markers) write_attrs(out, event->attributes);
    else write_frame_attrs(out, event->attributes, classic_event_frame, log.event_type_attributes, event->activity);
    out << '}';
  });
  out << '}';
  // Round EO: write_ocel_json leaves out an empty type catalog (no events or
  // no objects left, observed black-box: c56_0010); the transport keeps it.
  if (transport_markers || !classic_event_types.empty()) {
    out << ",\"ocel:eventTypes\":";
    write_classic_type_catalog(out, classic_event_types);
  }
  if (transport_markers || !classic_object_types.empty()) {
    out << ",\"ocel:objectTypes\":";
    write_classic_type_catalog(out, classic_object_types);
  }
  if (!log.e2e.empty()) {
    out << ",\"ocel:e2e\":";
    write_e2e(out, log, false);
  }
  out << ",\"ocel:objects\":{";
  ocel_rows::write_rows(out, objects.size(), [&](std::ostringstream& out, std::size_t row) {
    const auto* object = objects[row];
    if (row != 0) out << ',';
    write_string(out, object->id);
    out << ":{\"ocel:type\":";
    write_string(out, object->type);
    out << ",\"ocel:ovmap\":";
    if (transport_markers) write_attrs(out, object->attributes);
    else write_frame_attrs(out, object->attributes, classic_object_frame, log.object_type_attributes, object->type);
    out << ",\"ocel:o2o\":";
    write_o2o(out, o2o_by_source.of(object->id));
    out << '}';
  });
  out << '}';
  // Round EO: write_ocel_json writes no "ocel:objectChanges" for a log
  // without objects (observed black-box: c56_0010); the transport keeps it.
  if (transport_markers || !objects.empty()) {
    out << ",\"ocel:objectChanges\":";
    write_object_changes(out, log, transport_markers);
  }
  out << ",\"ocel:global-log\":";
  if (transport_markers) {
    write_global_category(out, log, "ocel:global-log");
  } else {
    // Round EO: write_ocel_json writes the log scope it computes, whatever
    // the log read: the objects frame's types in order, the frames' sorted
    // attribute names (as write_ocel_xml lists them), version and ordering
    // (observed black-box).
    out << "{\"ocel:object-types\":[";
    std::unordered_set<std::string_view> seen_types;
    bool first_type = true;
    for (const auto* object : objects) {
      if (!seen_types.insert(object->type).second) continue;
      if (!first_type) out << ',';
      first_type = false;
      write_string(out, object->type);
    }
    out << "],\"ocel:attribute-names\":[";
    bool first_name = true;
    for (const auto& name : ocel_frame::frame_attribute_names(log)) {
      if (!first_name) out << ',';
      first_name = false;
      write_string(out, name);
    }
    out << "],\"ocel:version\":\"1.0\",\"ocel:ordering\":\"timestamp\"}";
  }
  out << ",\"ocel:global-event\":";
  write_global_category(out, log, "ocel:global-event");
  out << ",\"ocel:global-object\":";
  write_global_category(out, log, "ocel:global-object");
  write_table_columns();
  write_keep_unrelated();
  if (transport_markers) {
    write_untyped_relations();
    write_text_values(false);
    write_text_changes(false);
    // Round EY: see read_classic_dates_as_texts.
    if (declares_dates(log)) out << ",\"minera:declaredDates\":true";
    write_naive_event_times();
    write_frame_hints();
    write_event_time_offset();
    write_nanoseconds();
    write_order_markers(false);
    // Round EE: read_ocel_json raises on an event time fromisoformat cannot
    // read (an empty or NaT time of a CSV or SQLite import, a text or float
    // time of an OCEL 1.0 XML one); the transport keeps them.
    if (std::any_of(log.events.begin(), log.events.end(), [](const OcelEvent& event) {
          if (event.raw_time != OcelRawTime::kNone) return true;
          try {
            (void)iso_wall_microseconds(event.timestamp);
            return false;
          } catch (const std::invalid_argument&) {
            return true;
          }
        }))
      out << ",\"minera:unreadableEventTimes\":true";
    // Round EW: an int or float qualifier travels as a JSON number, which
    // parse_ocel_json reads back only from a document that says so.
    write_typed_qualifiers();
    // Round EJ: a change time read_ocel_json cannot read (the NaT of an
    // OCEL 2.0 JSON change without a time) is kept between routes too.
    if (std::any_of(log.object_changes.begin(), log.object_changes.end(), [](const OcelObjectChange& change) {
          if (change.raw_time != OcelRawTime::kNone) return true;
          try {
            (void)iso_wall_microseconds(change.timestamp);
            return false;
          } catch (const std::invalid_argument&) {
            return true;
          }
        }))
      out << ",\"minera:unreadableChangeTimes\":true";
    if (log.event_activity_first) out << ",\"minera:eventActivityFirst\":true";
  }
  out << '}';
  return std::move(out).str();
}

EtotGraph discover_etot_classic(const Ocel& log) {
  // Round FD: the relations' activity and type (a temporary column may drop one).
  require_ocel_relation_column_kept(log, "ocel:activity");
  require_ocel_relation_column_kept(log, "ocel:type");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  std::unordered_map<std::uint64_t, std::size_t> counts;  // by activity and type
  ocel_ids::PlaceTable activities, types;
  std::vector<std::uint32_t> activity_of(ids.events.size()), type_of(ids.objects.size());
  for (std::size_t place = 0; place < activity_of.size(); ++place)
    activity_of[place] = activities.add(log.events[ids.event_row[place]].activity);
  for (std::size_t place = 0; place < type_of.size(); ++place)
    type_of[place] = types.add(log.objects[ids.object_row[place]].type);
  for (std::size_t i = 0; i < log.relations.size(); ++i)
    if (ids.listed(i)) ++counts[(std::uint64_t{activity_of[ids.event_of[i]]} << 32) | type_of[ids.object_of[i]]];
  EtotGraph result;
  std::set<std::string> related_activities, related_types;
  std::map<std::pair<std::string, std::string>, std::size_t> named;
  for (const auto& [pair, frequency] : counts) {
    const std::string activity(activities.id(static_cast<std::uint32_t>(pair >> 32)));
    const std::string type(types.id(static_cast<std::uint32_t>(pair)));
    related_activities.insert(activity);
    related_types.insert(type);
    named.emplace(std::pair(activity, type), frequency);
  }
  result.activities.assign(related_activities.begin(), related_activities.end());
  result.object_types.assign(related_types.begin(), related_types.end());
  for (const auto& [key, frequency] : named) result.edges.push_back({key.first, key.second, frequency});
  return result;
}

OtgGraph discover_otg_classic(const Ocel& log) {
  require_ocel_object_column(log, "ocel:type");
  require_ocel_relation_column(log, "ocel:eid");
  using Id = std::uint32_t;
  OtgGraph result;
  ocel_ids::PlaceTable type_names;
  for (const auto& object : log.objects) type_names.add(object.type);
  for (const auto place : ocel_ids::by_id(type_names)) result.object_types.emplace_back(type_names.id(place));

  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  std::vector<Id> type_of, number(ids.objects.size());  // by an object's number, which orders as its id
  for (const auto place : ocel_ids::by_id(ids.objects)) {
    number[place] = static_cast<Id>(type_of.size());
    type_of.push_back(type_names.find(log.objects[ids.object_row[place]].type));
  }
  // Each event's distinct objects. An object the log does not list has no
  // type to count, but its event has relations.
  std::vector<bool> related(ids.events.size());
  std::vector<std::vector<Id>> objects_of(ids.events.size());
  for (std::size_t i = 0; i < log.relations.size(); ++i) {
    if (ids.event_of[i] == ocel_ids::kNoPlace) continue;
    related[ids.event_of[i]] = true;
    if (ids.object_of[i] != ocel_ids::kNoPlace) objects_of[ids.event_of[i]].push_back(number[ids.object_of[i]]);
  }
  std::vector<Id> order;
  order.reserve(log.events.size());
  for (const auto& event : log.events) {
    const auto place = ids.events.find(event.id);
    if (!related[place]) throw std::out_of_range("'" + event.id + "'");
    order.push_back(place);
    ocdfg_index::sort_unique(objects_of[place]);
  }

  static constexpr std::array<const char*, 5> kRelations = {"object_interaction", "object_descendants", "object_cobirth",
                                                            "object_codeath", "object_inheritance"};
  std::array<std::unordered_map<std::uint64_t, std::size_t>, 5> counts;  // by the two types
  const auto add = [&](std::size_t relation, Id source, Id target) {
    ++counts[relation][(std::uint64_t{type_of[source]} << 32) | type_of[target]];
  };
  {
    std::vector<std::uint64_t> interactions;
    const auto distinct = [&] {
      detail::sort_in_parallel(interactions, std::less<>{});
      interactions.erase(std::unique(interactions.begin(), interactions.end()), interactions.end());
    };
    std::size_t compact_at = std::size_t{1} << 22;
    for (const auto event : order) {
      const auto& objects = objects_of[event];
      for (std::size_t i = 0; i < objects.size(); ++i)
        for (std::size_t j = i + 1; j < objects.size(); ++j)
          interactions.push_back((std::uint64_t{objects[i]} << 32) | objects[j]);
      if (interactions.size() > compact_at) {
        distinct();
        compact_at = std::max(compact_at, interactions.size() * 2);
      }
    }
    distinct();
    for (const auto pair : interactions) add(0, static_cast<Id>(pair >> 32), static_cast<Id>(pair));
  }
  // The events (by their place in the order) that hold an object first and
  // last. Descendants: an object seen before the event to one first seen
  // there; born together: first seen in one event; ended together: last seen
  // in one; inheritance: one ends in the event the other starts in, unless
  // they do so both ways.
  constexpr auto kNever = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> first(type_of.size(), kNever), last(type_of.size(), 0);
  for (std::size_t i = 0; i < order.size(); ++i)
    for (const auto object : objects_of[order[i]]) {
      if (first[object] == kNever) first[object] = i;
      last[object] = i;
    }
  std::vector<Id> old, born, ended;
  for (std::size_t i = 0; i < order.size(); ++i) {
    old.clear();
    born.clear();
    ended.clear();
    for (const auto object : objects_of[order[i]]) {
      (first[object] == i ? born : old).push_back(object);
      if (last[object] == i) ended.push_back(object);
    }
    for (const auto source : old)
      for (const auto target : born) add(1, source, target);
    for (std::size_t a = 0; a < born.size(); ++a)
      for (std::size_t b = a + 1; b < born.size(); ++b) add(2, born[a], born[b]);
    for (std::size_t a = 0; a < ended.size(); ++a)
      for (std::size_t b = a + 1; b < ended.size(); ++b) add(3, ended[a], ended[b]);
    for (const auto source : ended)
      for (const auto target : born)
        if (source != target && !(first[source] == i && last[target] == i)) add(4, source, target);
  }
  std::map<std::tuple<std::string, std::string, std::string>, std::size_t> named;
  for (std::size_t relation = 0; relation < counts.size(); ++relation)
    for (const auto& [types, frequency] : counts[relation])
      named.emplace(std::tuple(std::string(type_names.id(static_cast<Id>(types >> 32))), kRelations[relation],
                               std::string(type_names.id(static_cast<Id>(types)))),
                    frequency);
  for (const auto& [key, frequency] : named)
    result.edges.push_back({std::get<0>(key), std::get<1>(key), std::get<2>(key), frequency});
  return result;
}

std::string etot_json(const EtotGraph& graph) {
  std::ostringstream out;
  out << "{\"activities\":[";
  for (std::size_t i = 0; i < graph.activities.size(); ++i) {
    if (i != 0) out << ',';
    write_string(out, graph.activities[i]);
  }
  out << "],\"object_types\":[";
  for (std::size_t i = 0; i < graph.object_types.size(); ++i) {
    if (i != 0) out << ',';
    write_string(out, graph.object_types[i]);
  }
  out << "],\"edges\":[";
  for (std::size_t i = 0; i < graph.edges.size(); ++i) {
    if (i != 0) out << ',';
    const auto& edge = graph.edges[i];
    out << "{\"activity\":";
    write_string(out, edge.activity);
    out << ",\"object_type\":";
    write_string(out, edge.object_type);
    out << ",\"frequency\":" << edge.frequency << '}';
  }
  out << "]}";
  return out.str();
}

std::string otg_json(const OtgGraph& graph) {
  std::ostringstream out;
  out << "{\"object_types\":[";
  for (std::size_t i = 0; i < graph.object_types.size(); ++i) {
    if (i != 0) out << ',';
    write_string(out, graph.object_types[i]);
  }
  out << "],\"edges\":[";
  for (std::size_t i = 0; i < graph.edges.size(); ++i) {
    if (i != 0) out << ',';
    const auto& edge = graph.edges[i];
    out << "{\"source_type\":";
    write_string(out, edge.source_type);
    out << ",\"relation\":";
    write_string(out, edge.relation);
    out << ",\"target_type\":";
    write_string(out, edge.target_type);
    out << ",\"frequency\":" << edge.frequency << '}';
  }
  out << "]}";
  return out.str();
}

EtotGraph parse_etot_json(std::string_view json, const OcelJsonLimits& limits) {
  const auto parsed = Parser(json, limits, true).parse();
  const auto& root = obj(parsed, "ETOT graph");
  if (root.find("activities_indep") != root.end() ||
      root.find("activities_ot") != root.end() ||
      root.find("start_activities") != root.end() ||
      root.find("end_activities") != root.end() ||
      root.find("performance_computed") != root.end()) {
    throw std::invalid_argument("ETOT graph envelope does not match the selected kind");
  }
  EtotGraph result;
  result.activities = string_array(&required(root, "activities"),
                                   "activities");
  result.object_types = string_array(&required(root, "object_types"),
                                     "object_types");
  const auto& raw_edges = required(root, "edges");
  if (!raw_edges.is_array())
    throw std::invalid_argument("ETOT edges must be an array");
  result.edges.reserve(raw_edges.array().size());
  for (const auto& raw : raw_edges.array()) {
    const auto& edge = obj(raw, "ETOT edge");
    result.edges.push_back(
        {str(required(edge, "activity"), "activity"),
         str(required(edge, "object_type"), "object_type"),
         size_value(required(edge, "frequency"), "frequency")});
  }
  return result;
}

OtgGraph parse_otg_json(std::string_view json, const OcelJsonLimits& limits) {
  const auto parsed = Parser(json, limits, true).parse();
  const auto& root = obj(parsed, "OTG graph");
  if (root.find("activities") != root.end() ||
      root.find("activities_indep") != root.end() ||
      root.find("activities_ot") != root.end() ||
      root.find("start_activities") != root.end() ||
      root.find("end_activities") != root.end() ||
      root.find("performance_computed") != root.end()) {
    throw std::invalid_argument("OTG graph envelope does not match the selected kind");
  }
  OtgGraph result;
  result.object_types = string_array(&required(root, "object_types"),
                                     "object_types");
  const auto& raw_edges = required(root, "edges");
  if (!raw_edges.is_array())
    throw std::invalid_argument("OTG edges must be an array");
  result.edges.reserve(raw_edges.array().size());
  for (const auto& raw : raw_edges.array()) {
    const auto& edge = obj(raw, "OTG edge");
    result.edges.push_back(
        {str(required(edge, "source_type"), "source_type"),
         str(required(edge, "relation"), "relation"),
         str(required(edge, "target_type"), "target_type"),
         size_value(required(edge, "frequency"), "frequency")});
  }
  return result;
}

OcdfgGraph discover_ocdfg_classic(const Ocel& log, bool compute_edges_performance) {
  OcdfgDiscoveryOptions options;
  options.compute_edges_performance = compute_edges_performance;
  return discover_ocdfg_classic_with_options(log, options);
}

// An edge's first couple in the traversal of the events (smaller is
// earlier), keyed by object type and edge.
using OcdfgEdgeFirstSeen = std::map<std::pair<std::string, std::pair<std::string, std::string>>, std::size_t>;

// The edge association normalisation and performance shared by the
// canonical discovery and the reader-frame selector discovery (round FD):
// `timestamp` maps an event identifier to its time text, `first_seen`
// orders the edges for the first pair an attribute time column measures.
static void finish_ocdfg_edges(OcdfgGraph& result, const Ocel& log, const OcdfgDiscoveryOptions& options,
                               std::map<std::string, std::string>& timestamp, const OcdfgEdgeFirstSeen& first_seen) {
  auto normalize_activity = [](OcdfgActivityMetric& metric) {
    std::sort(metric.events.begin(), metric.events.end());
    metric.events.erase(std::unique(metric.events.begin(), metric.events.end()), metric.events.end());
    std::sort(metric.unique_objects.begin(), metric.unique_objects.end());
    metric.unique_objects.erase(std::unique(metric.unique_objects.begin(), metric.unique_objects.end()), metric.unique_objects.end());
  };
  // Round EL: a raw time column (OcelRawTime) fails on the first pair the
  // reference measures, the one whose events come first in the log
  // (observed black-box).
  if (options.compute_edges_performance && ocel_raw_event_times(log)) {
    std::unordered_map<std::string_view, std::size_t> position;
    for (std::size_t i = 0; i < log.events.size(); ++i) position.emplace(log.events[i].id, i);
    const auto at = [&](const std::string& id) {
      const auto found = position.find(id);
      return found == position.end() ? log.events.size() : found->second;
    };
    std::optional<std::pair<std::size_t, std::size_t>> first;
    for (const auto& [type, metrics] : result.edges)
      for (const auto& [pair, edge] : metrics)
        for (const auto& [from, to] : edge.event_couples) {
          const std::pair<std::size_t, std::size_t> key{at(from), at(to)};
          if (key.first < log.events.size() && key.second < log.events.size() && (!first || key < *first))
            first = key;
        }
    if (first)
      throw ocdfg_raw_pair_error(log.events[first->first].raw_time, log.events[first->second].raw_time,
                                 options.edge_performance_options && options.edge_performance_options->business_hours);
  }
  // Round FD: an events attribute column as the time column fails on the
  // first pair it cannot measure. The reference measures the object types
  // in the order of their first couple in the traversal of the events, each
  // type's edges in the order of their first couple, and an edge's couples
  // as a set, an order that depends on the hash seed (here the traversal's;
  // see calculate_ocdfg_edge_performance; observed black-box).
  if (options.compute_edges_performance && options.edge_performance_options) {
    const auto& time_key = options.edge_performance_options->timestamp_attribute;
    if (time_key && *time_key != "ocel:timestamp" && *time_key != "ocel:eid" && *time_key != "ocel:activity") {
      const auto seen = [&](const std::string& type, const std::pair<std::string, std::string>& pair) {
        const auto found = first_seen.find({type, pair});
        return found == first_seen.end() ? std::numeric_limits<std::size_t>::max() : found->second;
      };
      std::map<std::string, std::size_t> type_seen;
      for (const auto& [type, metrics] : result.edges) {
        auto& first = type_seen.try_emplace(type, std::numeric_limits<std::size_t>::max()).first->second;
        for (const auto& [pair, edge] : metrics) first = std::min(first, seen(type, pair));
      }
      std::vector<std::tuple<std::size_t, std::size_t, const OcdfgEdgeMetric*>> order;
      for (const auto& [type, metrics] : result.edges)
        for (const auto& [pair, edge] : metrics) order.emplace_back(type_seen.at(type), seen(type, pair), &edge);
      std::stable_sort(order.begin(), order.end(), [](const auto& a, const auto& b) {
        return std::tie(std::get<0>(a), std::get<1>(a)) < std::tie(std::get<0>(b), std::get<1>(b));
      });
      std::vector<std::pair<std::string, std::string>> couples;
      for (const auto& [type_first, edge_first, edge] : order) {
        std::set<std::pair<std::string, std::string>> distinct;
        for (const auto& couple : edge->event_couples)
          if (distinct.insert(couple).second) couples.push_back(couple);
      }
      (void)calculate_ocdfg_edge_performance(log, couples, *options.edge_performance_options);
    }
  }
  std::optional<detail::OcdfgEdgeTimer> timer;
  if (options.compute_edges_performance && options.edge_performance_options) timer.emplace(log, *options.edge_performance_options);
  for (auto& [type, metrics] : result.start_activities) for (auto& [act, metric] : metrics) normalize_activity(metric);
  for (auto& [type, metrics] : result.end_activities) for (auto& [act, metric] : metrics) normalize_activity(metric);
  for (auto& [type, metrics] : result.edges) for (auto& [pair, edge] : metrics) {
    std::sort(edge.event_couples.begin(), edge.event_couples.end()); edge.event_couples.erase(std::unique(edge.event_couples.begin(), edge.event_couples.end()), edge.event_couples.end());
    std::sort(edge.unique_objects.begin(), edge.unique_objects.end()); edge.unique_objects.erase(std::unique(edge.unique_objects.begin(), edge.unique_objects.end()), edge.unique_objects.end());
    std::sort(edge.event_objects.begin(), edge.event_objects.end()); edge.event_objects.erase(std::unique(edge.event_objects.begin(), edge.event_objects.end()), edge.event_objects.end());
    std::sort(edge.total_objects.begin(), edge.total_objects.end()); edge.total_objects.erase(std::unique(edge.total_objects.begin(), edge.total_objects.end()), edge.total_objects.end());
    edge.performance.clear();
    edge.performance_event_couples.clear();
    edge.performance_total_objects.clear();
    if (timer) {
      edge.performance_event_couples = (*timer)(edge.event_couples);
      std::vector<std::pair<std::string, std::string>> object_couples;
      object_couples.reserve(edge.total_objects.size());
      for (const auto& triple : edge.total_objects)
        object_couples.emplace_back(std::get<0>(triple), std::get<1>(triple));
      edge.performance_total_objects = (*timer)(object_couples);
      edge.performance = edge.performance_total_objects;
    } else if (options.compute_edges_performance) {
      // Round EH: a time column of None (Ocel::none_event_times) fails on
      // the first pair, as the reference's OC-DFG does (observed black-box).
      if (log.none_event_times && (!edge.event_couples.empty() || !edge.total_objects.empty()))
        throw OcdfgPerformanceError("TypeError",
                                    "unsupported operand type(s) for -: 'NoneType' and 'NoneType'");
      // Round EL: and so does a raw one (OcelRawTime).
      if (ocel_raw_event_times(log) && (!edge.event_couples.empty() || !edge.total_objects.empty())) {
        std::unordered_map<std::string_view, OcelRawTime> kinds;
        for (const auto& event : log.events) kinds.emplace(event.id, event.raw_time);
        const auto& [from, to] = !edge.event_couples.empty()
                                     ? edge.event_couples.front()
                                     : std::pair<std::string, std::string>(std::get<0>(edge.total_objects.front()),
                                                                           std::get<1>(edge.total_objects.front()));
        const auto kind = [&](const std::string& id) {
          const auto found = kinds.find(id);
          return found == kinds.end() ? OcelRawTime::kNaN : found->second;
        };
        throw ocdfg_raw_pair_error(kind(from), kind(to), false);
      }
      for (const auto& couple : edge.event_couples) {
        if (const auto seconds = legacy_edge_elapsed(timestamp[couple.first],
                                                     timestamp[couple.second]))
          edge.performance_event_couples.push_back(*seconds);
      }
      for (const auto& triple : edge.total_objects) {
        if (const auto seconds = legacy_edge_elapsed(timestamp[std::get<0>(triple)],
                                                     timestamp[std::get<1>(triple)]))
          edge.performance_total_objects.push_back(*seconds);
      }
      // Keep the historic field as the total-object projection.
      edge.performance = edge.performance_total_objects;
    }
    std::sort(edge.performance_event_couples.begin(),
              edge.performance_event_couples.end());
    std::sort(edge.performance_total_objects.begin(),
              edge.performance_total_objects.end());
    std::sort(edge.performance.begin(), edge.performance.end());
  }
}

// Round FD: the OC-DFG with selectors on a reader's frames (no declared
// relations frame). pm4py reads the activity column from the events and the
// relations frames, the type column from the objects and the relations
// frames, and the event id column (Parameters event id) from the relations
// and the events frames, all through the whole discovery: the relations
// frame holds its six columns only, so an attribute column as the activity
// or type raises KeyError, and ocel:eid or ocel:timestamp as the activity,
// ocel:oid as the type, ocel:activity or ocel:timestamp as the event id are
// valid. The errors come in this order: events[activity], objects[type],
// relations[activity], the relations' event id column ("Columns not found"),
// relations[type], events[event id]. The activity associations group the
// relation rows by their activity (and type) cells, the start and end
// activities take each object's first and last relation row, and the edges
// walk the events frame's identifiers as the edge metrics do (round FC):
// an identifier's activity is its first row's, its objects every relation
// row it labels, in row order, so a repeated identifier repeats them. An
// identifier's time is its first row's (observed black-box, probes fd
// t2/ocdp.py, ocdp2.py, ocdp3.py; sweep fd q/ocd.py). Labels are the cells'
// texts.
static OcdfgGraph discover_ocdfg_reader_frames(const Ocel& log, const OcdfgDiscoveryOptions& options,
                                               const std::string& activity_column,
                                               const std::string& type_column,
                                               const std::string& event_id_column) {
  static const std::set<std::string> relation_frame = {"ocel:eid",  "ocel:activity", "ocel:timestamp",
                                                       "ocel:oid",  "ocel:type",     "ocel:qualifier"};
  const auto key_error = [](const std::string& text) {
    throw OcdfgPerformanceError("KeyError", ocel_frame::python_str_repr(text));
  };
  std::set<std::string> event_frame_columns, object_frame_columns;
  if (log.table_columns.events) {
    event_frame_columns.insert(log.table_columns.events->begin(), log.table_columns.events->end());
  } else {
    event_frame_columns = {"ocel:eid", "ocel:activity", "ocel:timestamp"};
    const auto frame = ocel_frame::event_frame(log);
    event_frame_columns.insert(frame.names().begin(), frame.names().end());
  }
  if (log.table_columns.objects) {
    object_frame_columns.insert(log.table_columns.objects->begin(), log.table_columns.objects->end());
  } else {
    object_frame_columns = {"ocel:oid", "ocel:type"};
    const auto frame = ocel_frame::object_frame(log);
    object_frame_columns.insert(frame.names().begin(), frame.names().end());
  }
  if (!event_frame_columns.contains(activity_column)) key_error(activity_column);
  if (!object_frame_columns.contains(type_column)) key_error(type_column);
  if (!relation_frame.contains(activity_column)) key_error(activity_column);
  if (!relation_frame.contains(event_id_column))
    key_error("Columns not found: " + ocel_frame::python_str_repr(event_id_column));
  if (!relation_frame.contains(type_column)) key_error(type_column);
  if (!event_frame_columns.contains(event_id_column)) key_error(event_id_column);
  // Every selector now names a column both frames hold: the event's id,
  // activity or time, the object's id or type.
  // A missing time (an OCEL CSV row's empty cell) is NaT, labelled "NaT";
  // in a naive time column the activities list it as None. As the activity
  // it is a null label: the activity associations drop its rows, the start
  // and end activities take an object's first and last label that is not
  // null (with its first and last row's event, none if all are null), and
  // the edges label it NaT (observed black-box, probe fd probe/p10.py).
  static const std::string kNaT = "NaT", kNone = "None";
  const auto& missing_time = log.naive_event_time_unit.empty() ? kNaT : kNone;
  // Round FF: the times are Timestamps, one label per instant however the
  // texts spell it ("...Z" and "...+00:00"; observed black-box, probe ff
  // t3/tsk2.jsonocel): the first spelling in event order names it.
  std::unordered_map<std::string, const std::string*> time_label;
  if (activity_column == "ocel:timestamp" || event_id_column == "ocel:timestamp") {
    std::map<std::pair<std::int64_t, std::uint32_t>, const std::string*> first_spelling;
    for (const auto& event : log.events) {
      if (event.timestamp.empty() || time_label.count(event.timestamp)) continue;
      const auto parsed = parse_timestamp_exact(event.timestamp);
      time_label.emplace(event.timestamp,
                         parsed ? first_spelling.try_emplace({parsed->seconds, parsed->nanoseconds}, &event.timestamp)
                                      .first->second
                                : &event.timestamp);
    }
  }
  const auto event_label = [&missing_time, &time_label](const OcelEvent& event,
                                                        const std::string& key) -> const std::string& {
    if (key == "ocel:eid") return event.id;
    if (key == "ocel:activity") return event.activity;
    if (event.timestamp.empty()) return missing_time;
    const auto found = time_label.find(event.timestamp);
    return found == time_label.end() ? event.timestamp : *found->second;
  };
  const auto object_label = [](const OcelObject& object, const std::string& key) -> const std::string& {
    return key == "ocel:oid" ? object.id : object.type;
  };
  OcdfgGraph result;
  result.performance_computed = options.compute_edges_performance;
  std::set<std::string> activities, types;
  for (const auto& event : log.events) activities.insert(event_label(event, activity_column));
  for (const auto& object : log.objects) types.insert(object_label(object, type_column));
  result.activities.assign(activities.begin(), activities.end());
  result.object_types.assign(types.begin(), types.end());

  std::unordered_map<std::string, const OcelEvent*> event_by_id;
  std::unordered_map<std::string, const OcelObject*> object_by_id;
  for (const auto& event : log.events) event_by_id.emplace(event.id, &event);
  for (const auto& object : log.objects) object_by_id.emplace(object.id, &object);
  // Round FI: a missing time as the event id is NaT, a null cell: the
  // activity associations keep it (pandas' agg(list) keeps NaT, printed
  // "NaT" in a naive column too), the start and end activities read each
  // column's first and last cell that is not null (groupby first()/last()),
  // so an object's start or end event is its first or last row with a time
  // (NaT when none has one), and the edges skip it (the groupby drops the
  // NaT key, as the edge metrics do, FH1-1; observed black-box, fi
  // t1/p2.py on OCEL CSV logs with empty times).
  const auto id_label = [&](const OcelEvent& event) -> const std::string& {
    if (event_id_column == "ocel:timestamp" && event.timestamp.empty()) return kNaT;
    return event_label(event, event_id_column);
  };
  struct Row { std::string event; std::string object; std::string activity; std::string type; bool null_activity; bool null_event; };
  std::vector<Row> rows;
  for (const auto& relation : log.relations) {
    const auto event = event_by_id.find(relation.event_id);
    const auto object = object_by_id.find(relation.object_id);
    if (event == event_by_id.end() || object == object_by_id.end()) continue;
    rows.push_back({id_label(*event->second), relation.object_id,
                    event_label(*event->second, activity_column), object_label(*object->second, type_column),
                    activity_column == "ocel:timestamp" && event->second->timestamp.empty(),
                    event_id_column == "ocel:timestamp" && event->second->timestamp.empty()});
  }
  const auto add_association = [](OcdfgActivityMetric& metric, const std::string& event, const std::string& object) {
    metric.events.push_back(event);
    metric.unique_objects.push_back(object);
    metric.event_objects.emplace_back(event, object);
    metric.total_objects.emplace_back(event, object);
  };
  const auto normalize = [](OcdfgActivityMetric& metric) {
    std::sort(metric.events.begin(), metric.events.end());
    metric.events.erase(std::unique(metric.events.begin(), metric.events.end()), metric.events.end());
    std::sort(metric.unique_objects.begin(), metric.unique_objects.end());
    metric.unique_objects.erase(std::unique(metric.unique_objects.begin(), metric.unique_objects.end()),
                                metric.unique_objects.end());
  };
  struct Bounds {
    std::size_t first, last;
    std::optional<std::size_t> first_label, last_label, first_event, last_event;
  };
  std::map<std::string, Bounds> bounds;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    const auto& row = rows[i];
    auto& types = result.activities_ot[row.type];
    if (!row.null_activity) {
      add_association(result.activities_indep[row.activity], row.event, row.object);
      add_association(types[row.activity], row.event, row.object);
    }
    auto& range = bounds.try_emplace(row.object, Bounds{i, i, std::nullopt, std::nullopt, std::nullopt, std::nullopt})
                      .first->second;
    range.last = i;
    if (!row.null_activity) {
      if (!range.first_label) range.first_label = i;
      range.last_label = i;
    }
    if (!row.null_event) {
      if (!range.first_event) range.first_event = i;
      range.last_event = i;
    }
  }
  for (const auto& [object, range] : bounds) {
    const auto& first = rows[range.first];
    const auto& last = rows[range.last];
    auto& starts = result.start_activities[first.type];
    auto& ends = result.end_activities[last.type];
    const auto& first_event = range.first_event ? rows[*range.first_event].event : kNaT;
    const auto& last_event = range.last_event ? rows[*range.last_event].event : kNaT;
    if (range.first_label) add_association(starts[rows[*range.first_label].activity], first_event, object);
    if (range.last_label) add_association(ends[rows[*range.last_label].activity], last_event, object);
  }
  for (auto& [activity, metric] : result.activities_indep) normalize(metric);
  for (auto& [type, metrics] : result.activities_ot) for (auto& [activity, metric] : metrics) normalize(metric);
  for (auto& [type, metrics] : result.start_activities) for (auto& [activity, metric] : metrics) normalize(metric);
  for (auto& [type, metrics] : result.end_activities) for (auto& [activity, metric] : metrics) normalize(metric);

  std::vector<const std::string*> identifiers;
  std::unordered_map<std::string, std::string> activity_of;
  std::map<std::string, std::string> timestamp;
  identifiers.reserve(log.events.size());
  for (const auto& event : log.events) {
    if (event_id_column == "ocel:timestamp" && event.timestamp.empty()) continue;  // NaT: no group
    const auto& identifier = event_label(event, event_id_column);
    identifiers.push_back(&identifier);
    activity_of.try_emplace(identifier, activity_column == "ocel:timestamp" && event.timestamp.empty()
                                            ? kNaT
                                            : event_label(event, activity_column));
    timestamp.try_emplace(identifier, event.timestamp);
  }
  std::unordered_map<std::string, std::vector<std::string>> objects_of;
  for (const auto& row : rows)
    if (!row.null_event) objects_of[row.event].push_back(row.object);
  std::unordered_map<std::string, std::string> type_of;
  for (const auto& object : log.objects) type_of.try_emplace(object.id, object_label(object, type_column));
  std::unordered_map<std::string, std::string> history;
  OcdfgEdgeFirstSeen first_seen;
  for (const auto* identifier : identifiers) {
    const auto related = objects_of.find(*identifier);
    if (related == objects_of.end()) continue;
    for (const auto& object : related->second) {
      const auto previous = history.find(object);
      if (previous != history.end()) {
        const auto type = type_of.find(object);
        if (type == type_of.end()) key_error(object);
        std::pair<std::string, std::string> pair{activity_of.at(previous->second), activity_of.at(*identifier)};
        first_seen.try_emplace({type->second, pair}, first_seen.size());
        auto& edge = result.edges[type->second][pair];
        edge.event_couples.emplace_back(previous->second, *identifier);
        edge.unique_objects.push_back(object);
        edge.event_objects.emplace_back(previous->second, *identifier, object);
        edge.total_objects.emplace_back(previous->second, *identifier, object);
      }
      history[object] = *identifier;
    }
  }
  finish_ocdfg_edges(result, log, options, timestamp, first_seen);
  return result;
}

// The seconds between the events of each edge, from the times' texts
// (legacy_edge_elapsed), each read once.
static void measure_ocdfg_edges(ocdfg_index::Graph& graph, const Ocel& log,
                                const std::vector<std::uint32_t>& event_rows) {
  std::vector<std::optional<ParsedExactTimestamp>> times(event_rows.size());
  std::vector<char> missing(event_rows.size());
  detail::in_parallel_parts(event_rows.size(), 20000, [&](std::size_t begin, std::size_t end) {
    for (std::size_t event = begin; event < end; ++event) {
      const auto& text = log.events[event_rows[event]].timestamp;
      missing[event] = ocel_frame::nat_time_text(text);
      if (!missing[event]) times[event] = parse_timestamp_exact(text);
    }
  });
  const auto elapsed = [&](std::uint32_t from, std::uint32_t to) -> std::optional<double> {
    if (missing[from] || missing[to]) return 0.0;
    if (times[from] && times[to]) return ocdfg_elapsed_seconds(*times[from], *times[to]);
    return legacy_edge_elapsed(log.events[event_rows[from]].timestamp, log.events[event_rows[to]].timestamp);
  };
  ocdfg_index::Tasks tasks;
  for (auto& [type, metrics] : graph.edges)
    for (auto& [names, metric] : metrics) {
      auto& edge = metric;
      tasks.add(edge.couples.size(), [&] {
        edge.couple_seconds.reserve(edge.couples.size());
        for (const auto& [from, to] : edge.couples)
          if (const auto seconds = elapsed(from, to)) edge.couple_seconds.push_back(*seconds);
        std::sort(edge.couple_seconds.begin(), edge.couple_seconds.end());
      });
      tasks.add(edge.triples.size(), [&] {
        edge.seconds.reserve(edge.triples.size());
        for (const auto& triple : edge.triples)
          if (const auto seconds = elapsed(triple[0], triple[1])) edge.seconds.push_back(*seconds);
        std::sort(edge.seconds.begin(), edge.seconds.end());
      });
    }
  tasks.run();
}

// The discovery, over numbers where they carry it all, else (selectors on a
// reader's frames, explicit timing, times that raise) as a graph of ids.
// `projected` holds the selected labels' log, which the numbers point into.
static std::variant<ocdfg_index::Graph, OcdfgGraph> discover_ocdfg(const Ocel& log, const OcdfgDiscoveryOptions& options,
                                                                   std::optional<Ocel>& projected) {
  const auto column = [](const std::string& selected, bool event) {
    if (selected.empty() || (event && (selected == "activity" ||
                                      selected == "concept:name")) ||
        (!event && (selected == "type" || selected == "object_type")))
      return std::string(event ? "ocel:activity" : "ocel:type");
    return selected;
  };
  std::set<std::string> event_columns{"ocel:eid", "ocel:activity", "ocel:timestamp"};
  std::set<std::string> object_columns{"ocel:oid", "ocel:type"};
  for (const auto& event : log.events)
    for (const auto& attribute : event.attributes) event_columns.insert(attribute.key);
  for (const auto& object : log.objects)
    for (const auto& attribute : object.attributes) object_columns.insert(attribute.key);
  for (const auto& [type, schema] : log.event_type_attributes)
    for (const auto& [name, value_type] : schema) event_columns.insert(name);
  for (const auto& [type, schema] : log.object_type_attributes)
    for (const auto& [name, value_type] : schema) object_columns.insert(name);
  std::set<std::string> relation_columns = event_columns;
  relation_columns.insert(object_columns.begin(), object_columns.end());
  relation_columns.insert("ocel:qualifier");
  const auto require_column = [](const auto& declared, const auto& inferred,
                                  const std::string& name) {
    const bool found = declared
        ? std::find(declared->begin(), declared->end(), name) != declared->end()
        : inferred.count(name) != 0;
    if (!found) throw std::out_of_range("'" + name + "'");
  };
  const auto activity_column = column(options.activity_attribute, true);
  const auto type_column = column(options.object_type_attribute, false);
  // Round FD: selectors on a reader's frames (see discover_ocdfg_reader_frames).
  const auto& timing = options.edge_performance_options;
  const std::string event_id_column =
      timing && timing->event_id_attribute ? *timing->event_id_attribute : std::string("ocel:eid");
  if (!log.table_columns.relations &&
      (activity_column != "ocel:activity" || type_column != "ocel:type" || event_id_column != "ocel:eid"))
    return discover_ocdfg_reader_frames(log, options, activity_column, type_column, event_id_column);
  // Round DV: a degenerate relations frame fails on the activity first.
  require_ocel_relation_column(log, activity_column);
  require_column(log.table_columns.events, event_columns, activity_column);
  require_column(log.table_columns.objects, object_columns, type_column);
  require_column(log.table_columns.relations, relation_columns, activity_column);
  require_column(log.table_columns.relations, relation_columns, type_column);
  if (!ocel_labels_are_canonical(options.activity_attribute, options.object_type_attribute))
    projected = project_ocel_labels(log, options.activity_attribute, options.object_type_attribute, "OCDFG");
  const Ocel& labelled = projected ? *projected : log;
  std::vector<std::uint32_t> event_rows;
  auto graph = ocdfg_index::build(labelled, event_rows);
  graph.performance_computed = options.compute_edges_performance;
  if (!options.compute_edges_performance) return graph;
  if (!options.edge_performance_options && !log.none_event_times && !ocel_raw_event_times(log)) {
    measure_ocdfg_edges(graph, labelled, event_rows);
    return graph;
  }
  auto result = ocdfg_index::with_ids(graph);
  std::map<std::string, std::string> timestamp;
  for (std::size_t event = 0; event < event_rows.size(); ++event)
    timestamp.emplace(graph.events[event], labelled.events[event_rows[event]].timestamp);
  OcdfgEdgeFirstSeen first_seen;
  for (const auto& [type, metrics] : graph.edges)
    for (const auto& [names, edge] : metrics) first_seen.emplace(std::pair(type, names), edge.first_seen);
  finish_ocdfg_edges(result, log, options, timestamp, first_seen);
  return result;
}

OcdfgGraph discover_ocdfg_classic_with_options(
    const Ocel& log, const OcdfgDiscoveryOptions& options) {
  std::optional<Ocel> projected;
  auto graph = discover_ocdfg(log, options, projected);
  if (auto* with_ids = std::get_if<OcdfgGraph>(&graph)) return std::move(*with_ids);
  return ocdfg_index::with_ids(std::get<ocdfg_index::Graph>(graph));
}

// The seconds between the events of an edge, summed up.
static void write_seconds_summary(std::ostringstream& out, const std::vector<double>& seconds) {
  std::vector<double> sorted;
  sorted.reserve(seconds.size());
  double total = 0;
  for (const auto value : seconds)
    if (std::isfinite(value)) {
      sorted.push_back(value);
      total += value;
    }
  if (!std::is_sorted(sorted.begin(), sorted.end())) std::sort(sorted.begin(), sorted.end());
  out << "{\"count\":" << sorted.size();
  if (!sorted.empty() && std::isfinite(total)) {
    const auto middle = sorted.size() / 2;
    const auto median = sorted.size() % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    out << ",\"total\":" << total << ",\"mean\":" << total / static_cast<double>(sorted.size()) << ",\"median\":" << median
        << ",\"min\":" << sorted.front() << ",\"max\":" << sorted.back();
  }
  out << '}';
}

static void write_ocdfg_summary(std::ostringstream& out, const ocdfg_index::Graph& graph) {
  using ocdfg_index::sort_unique;
  out.imbue(std::locale::classic());
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  const auto strings = [&](const auto& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto entries = [&](const auto& map, const auto& write) {
    out << '{';
    bool first = true;
    for (const auto& [name, value] : map) {
      if (!std::exchange(first, false)) out << ',';
      write_string(out, name);
      out << ':';
      write(value);
    }
    out << '}';
  };
  // What takes time is worked out before the writing, on several threads.
  ocdfg_index::Tasks tasks;
  std::unordered_map<const ocdfg_index::ActivityMetric*, std::size_t> distinct_links;
  const auto count_links = [&](const auto& metrics) {
    for (const auto& [name, metric] : metrics) {
      const auto& links = metric.links;
      auto& count = distinct_links[&metric];  // stays where it is as others come in
      tasks.add(links.size(), [&links, &count] {
        auto pairs = links;
        sort_unique(pairs);
        count = pairs.size();
      });
    }
  };
  count_links(graph.activities_indep);
  for (const auto* maps : {&graph.activities_ot, &graph.start_activities, &graph.end_activities})
    for (const auto& [type, metrics] : *maps) count_links(metrics);
  const auto activity = [&](const ocdfg_index::ActivityMetric& metric) {
    const auto pairs = distinct_links.at(&metric);
    out << "{\"events\":" << metric.events.size() << ",\"unique_objects\":" << metric.objects.size()
        << ",\"event_objects\":" << pairs << ",\"total_objects\":" << pairs
        << ",\"links\":" << metric.links.size() << '}';
  };
  const auto activities = [&](const auto& metrics) { entries(metrics, activity); };
  const auto edge_counts = [](std::ostringstream& text, const ocdfg_index::Names& names,
                              const ocdfg_index::EdgeMetric& edge) {
    text << "\"source_activity\":";
    write_string(text, names.first);
    text << ",\"target_activity\":";
    write_string(text, names.second);
    text << ",\"event_couples\":" << edge.couples.size() << ",\"unique_objects\":" << edge.objects.size()
         << ",\"event_objects\":" << edge.triples.size() << ",\"total_objects\":" << edge.triples.size()
         << ",\"performance\":";
    write_seconds_summary(text, edge.seconds);
  };
  // One flow for all the types that take it, whose events they may share.
  std::map<ocdfg_index::Names, std::vector<std::pair<std::string, const ocdfg_index::EdgeMetric*>>> flows;
  for (const auto& [type, metrics] : graph.edges)
    for (const auto& [names, edge] : metrics) flows[names].emplace_back(type, &edge);
  std::map<ocdfg_index::Names, std::string> shared_flows;  // the counts of those several types take
  for (const auto& flow : flows) {
    if (flow.second.size() < 2) continue;
    std::size_t size = 0;
    for (const auto& [type, edge] : flow.second) size += edge->triples.size();
    auto& written = shared_flows[flow.first];
    tasks.add(size * 3, [&flow, &written, &edge_counts] {
      ocdfg_index::EdgeMetric all;
      const auto append = [](auto& target, const auto& part) { target.insert(target.end(), part.begin(), part.end()); };
      for (const auto& [type, edge] : flow.second) {
        append(all.couples, edge->couples);
        append(all.objects, edge->objects);
        append(all.triples, edge->triples);
        append(all.seconds, edge->seconds);
      }
      sort_unique(all.couples);
      sort_unique(all.objects);
      sort_unique(all.triples);
      std::ostringstream text;
      text.imbue(std::locale::classic());
      text << std::setprecision(std::numeric_limits<double>::max_digits10);
      edge_counts(text, flow.first, all);
      written = text.str();
    });
  }
  tasks.run();

  out << "{\"summary\":true,\"activities\":";
  strings(graph.activities);
  out << ",\"object_types\":";
  strings(graph.object_types);
  out << ",\"activities_indep\":";
  activities(graph.activities_indep);
  out << ",\"activities_ot\":";
  entries(graph.activities_ot, activities);
  // What a type's activities hold together: an object takes part in many.
  out << ",\"type_totals\":";
  entries(graph.activities_ot, [&](const auto& metrics) {
    std::vector<bool> events(graph.events.size()), objects(graph.objects.size());
    std::size_t links = 0;
    for (const auto& [name, metric] : metrics) {
      for (const auto event : metric.events) events[event] = true;
      for (const auto object : metric.objects) objects[object] = true;
      links += metric.links.size();
    }
    out << "{\"objects\":" << std::count(objects.begin(), objects.end(), true)
        << ",\"events\":" << std::count(events.begin(), events.end(), true) << ",\"links\":" << links << '}';
  });
  out << ",\"start_activities\":";
  entries(graph.start_activities, activities);
  out << ",\"end_activities\":";
  entries(graph.end_activities, activities);
  out << ",\"edges\":";
  entries(graph.edges, [&](const auto& metrics) {
    out << '{';
    std::set<std::string> used_keys;
    bool first = true;
    for (const auto& [names, edge] : metrics) {
      if (!std::exchange(first, false)) out << ',';
      write_string(out, ocdfg_edge_key(used_keys, names.first, names.second));
      out << ":{";
      edge_counts(out, names, edge);
      out << '}';
    }
    out << '}';
  });
  out << ",\"merged_edges\":[";
  bool first = true;
  for (const auto& [names, parts] : flows) {
    if (!std::exchange(first, false)) out << ',';
    out << "{\"object_types\":[";
    for (std::size_t i = 0; i < parts.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, parts[i].first);
    }
    out << "],";
    if (parts.size() == 1) edge_counts(out, names, *parts.front().second);
    else out << shared_flows.at(names);
    out << '}';
  }
  out << "],\"performance_computed\":" << (graph.performance_computed ? "true" : "false") << '}';
}

std::string summarize_ocdfg_json(const Ocel& log, const OcdfgDiscoveryOptions& options) {
  std::optional<Ocel> projected;
  const auto graph = discover_ocdfg(log, options, projected);
  std::ostringstream out;
  if (const auto* with_ids = std::get_if<OcdfgGraph>(&graph)) write_ocdfg_summary(out, ocdfg_index::of_ids(*with_ids));
  else write_ocdfg_summary(out, std::get<ocdfg_index::Graph>(graph));
  return out.str();
}

std::string serialize_ocdfg_json(const OcdfgGraph& graph) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  const auto performance_number = [&](double value) {
    // A bare -0 is an integer token and loses its sign when read as JSON.
    if (value == 0.0 && std::signbit(value)) out << "-0.0";
    else out << value;
  };
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto activity_metric = [&](const OcdfgActivityMetric& metric) {
    out << "{\"events\":";
    strings(metric.events);
    out << ",\"unique_objects\":";
    strings(metric.unique_objects);
    out << ",\"event_objects\":[";
    for (std::size_t i = 0; i < metric.event_objects.size(); ++i) {
      if (i != 0) out << ',';
      out << '[';
      write_string(out, metric.event_objects[i].first);
      out << ',';
      write_string(out, metric.event_objects[i].second);
      out << ']';
    }
    out << "],\"total_objects\":[";
    const auto& total_objects = metric.total_objects.empty()
                                    ? metric.event_objects
                                    : metric.total_objects;
    for (std::size_t i = 0; i < total_objects.size(); ++i) {
      if (i != 0) out << ',';
      out << '[';
      write_string(out, total_objects[i].first);
      out << ',';
      write_string(out, total_objects[i].second);
      out << ']';
    }
    out << "]}";
  };
  const auto activity_map = [&](const auto& metrics) {
    out << '{';
    bool first = true;
    for (const auto& [activity_name, metric] : metrics) {
      if (!first) out << ',';
      first = false;
      write_string(out, activity_name);
      out << ':';
      activity_metric(metric);
    }
    out << '}';
  };
  const auto nested_activity_map = [&](const auto& metrics) {
    out << '{';
    bool first_type = true;
    for (const auto& [object_type_name, activities_for_type] : metrics) {
      if (!first_type) out << ',';
      first_type = false;
      write_string(out, object_type_name);
      out << ':';
      activity_map(activities_for_type);
    }
    out << '}';
  };

  out << "{\"activities\":";
  strings(graph.activities);
  out << ",\"object_types\":";
  strings(graph.object_types);
  out << ",\"activities_indep\":";
  activity_map(graph.activities_indep);
  out << ",\"activities_ot\":";
  nested_activity_map(graph.activities_ot);
  out << ",\"start_activities\":";
  nested_activity_map(graph.start_activities);
  out << ",\"end_activities\":";
  nested_activity_map(graph.end_activities);
  out << ",\"edges\":{";
  bool first_type = true;
  for (const auto& [object_type_name, edges_for_type] : graph.edges) {
    if (!first_type) out << ',';
    first_type = false;
    write_string(out, object_type_name);
    out << ":{";
    bool first_edge = true;
    std::set<std::string> used_keys;
    for (const auto& [activity_pair, edge] : edges_for_type) {
      if (!first_edge) out << ',';
      first_edge = false;
      write_string(out, ocdfg_edge_key(used_keys, activity_pair.first, activity_pair.second));
      out << ":{\"source_activity\":";
      write_string(out, activity_pair.first);
      out << ",\"target_activity\":";
      write_string(out, activity_pair.second);
      out << ",\"event_couples\":[";
      for (std::size_t i = 0; i < edge.event_couples.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, edge.event_couples[i].first);
        out << ',';
        write_string(out, edge.event_couples[i].second);
        out << ']';
      }
      out << "],\"unique_objects\":";
      strings(edge.unique_objects);
      out << ",\"event_objects\":[";
      for (std::size_t i = 0; i < edge.event_objects.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, std::get<0>(edge.event_objects[i]));
        out << ',';
        write_string(out, std::get<1>(edge.event_objects[i]));
        out << ',';
        write_string(out, std::get<2>(edge.event_objects[i]));
        out << ']';
      }
      out << "],\"total_objects\":[";
      const auto& total_objects = edge.total_objects.empty()
                                      ? edge.event_objects
                                      : edge.total_objects;
      for (std::size_t i = 0; i < total_objects.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, std::get<0>(total_objects[i]));
        out << ',';
        write_string(out, std::get<1>(total_objects[i]));
        out << ',';
        write_string(out, std::get<2>(total_objects[i]));
        out << ']';
      }
      out << "],\"performance\":[";
      for (std::size_t i = 0; i < edge.performance.size(); ++i) {
        if (i != 0) out << ',';
        out.precision(17);
        performance_number(edge.performance[i]);
      }
      out << "],\"performance_event_couples\":[";
      for (std::size_t i = 0; i < edge.performance_event_couples.size(); ++i) {
        if (i != 0) out << ',';
        out.precision(17);
        performance_number(edge.performance_event_couples[i]);
      }
      out << "],\"performance_total_objects\":[";
      for (std::size_t i = 0; i < edge.performance_total_objects.size(); ++i) {
        if (i != 0) out << ',';
        out.precision(17);
        performance_number(edge.performance_total_objects[i]);
      }
      out << "]}";
    }
    out << '}';
  }
  out << "},\"performance_computed\":"
      << (graph.performance_computed ? "true" : "false") << '}';
  return out.str();
}

OcdfgGraph parse_ocdfg_json(std::string_view json,
                            const OcelJsonLimits& limits) {
  const auto parsed = Parser(json, limits).parse();
  const auto& root = obj(parsed, "OCDFG graph");
  OcdfgGraph result;
  result.activities =
      string_array(&required(root, "activities"), "activities");
  result.object_types =
      string_array(&required(root, "object_types"), "object_types");

  const auto parse_activity_metric = [&](const Json& raw,
                                          std::string_view context) {
    const auto& fields = obj(raw, context);
    OcdfgActivityMetric metric;
    metric.events = string_array(optional(fields, "events"), "events");
    metric.unique_objects =
        string_array(optional(fields, "unique_objects"), "unique_objects");
    metric.event_objects =
        pair_array(optional(fields, "event_objects"), "event_objects");
    metric.total_objects =
        pair_array(optional(fields, "total_objects"), "total_objects");
    return metric;
  };

  const auto parse_activity_map = [&](const Json* raw,
                                      std::string_view context,
                                      std::map<std::string, OcdfgActivityMetric>&
                                          target) {
    if (raw == nullptr) return;
    const auto& values = obj(*raw, context);
    for (const auto& [name, metric] : values) {
      target.emplace(name, parse_activity_metric(
                              metric, std::string(context) + ":" + name));
    }
  };
  const auto parse_nested_activity_map =
      [&](const Json* raw, std::string_view context,
          std::map<std::string,
                   std::map<std::string, OcdfgActivityMetric>>& target) {
        if (raw == nullptr) return;
        const auto& values = obj(*raw, context);
        for (const auto& [type, activities] : values) {
          const auto& activity_values = obj(
              activities, std::string(context) + ":" + type);
          auto& destination = target[type];
          for (const auto& [name, metric] : activity_values) {
            destination.emplace(
                name, parse_activity_metric(
                          metric, std::string(context) + ":" + type + ":" +
                                      name));
          }
        }
      };

  parse_activity_map(optional(root, "activities_indep"), "activities_indep",
                     result.activities_indep);
  parse_nested_activity_map(optional(root, "activities_ot"), "activities_ot",
                            result.activities_ot);
  parse_nested_activity_map(optional(root, "start_activities"),
                            "start_activities", result.start_activities);
  parse_nested_activity_map(optional(root, "end_activities"), "end_activities",
                            result.end_activities);

  const auto parse_edge_metric = [&](const Json& raw,
                                     std::string_view context) {
    const auto& fields = obj(raw, context);
    OcdfgEdgeMetric metric;
    metric.event_couples =
        pair_array(optional(fields, "event_couples"), "event_couples");
    metric.unique_objects =
        string_array(optional(fields, "unique_objects"), "unique_objects");
    metric.event_objects =
        triple_array(optional(fields, "event_objects"), "event_objects");
    metric.total_objects =
        triple_array(optional(fields, "total_objects"), "total_objects");
    metric.performance =
        number_array(optional(fields, "performance"), "performance");
    metric.performance_event_couples = number_array(
        optional(fields, "performance_event_couples"),
        "performance_event_couples");
    metric.performance_total_objects = number_array(
        optional(fields, "performance_total_objects"),
        "performance_total_objects");
    return metric;
  };

  const auto& edge_types = obj(required(root, "edges"), "edges");
  for (const auto& [type, raw_for_type] : edge_types) {
    const auto& raw_map = obj(raw_for_type, "edges type " + type);
    auto& destination = result.edges[type];
    for (const auto& [key, raw_metric] : raw_map) {
      const auto& fields = obj(raw_metric, "OCDFG edge " + key);
      // The endpoint fields name the pair (an activity may be empty or hold
      // "->"); only a document without them splits the key.
      std::string source;
      std::string target;
      const auto* source_value = optional(fields, "source_activity");
      const auto* target_value = optional(fields, "target_activity");
      if (source_value) source = str(*source_value, "source_activity");
      if (target_value) target = str(*target_value, "target_activity");
      if (!source_value || !target_value) {
        const auto separator = key.find("->");
        if (separator == std::string::npos || separator == 0 ||
            separator + 2 >= key.size())
          throw std::invalid_argument(
              "OCDFG edge requires source_activity and target_activity");
        source = key.substr(0, separator);
        target = key.substr(separator + 2);
      }
      auto metric = parse_edge_metric(
          raw_metric, "OCDFG edge " + type + ":" + key);
      if (!destination.emplace(std::make_pair(source, target),
                               std::move(metric))
               .second)
        throw std::invalid_argument("duplicate OCDFG edge");
    }
  }
  if (const auto* performance = optional(root, "performance_computed")) {
    if (!performance->is_bool())
      throw std::invalid_argument(
          "OCDFG performance_computed must be boolean");
    result.performance_computed = std::get<bool>(performance->value);
  }
  return result;
}

OcpnGraph discover_ocpn(const Ocel& log, const OcpnDiscoveryOptions& options) {
  if (!std::isfinite(options.double_arc_threshold) ||
      options.double_arc_threshold < 0.0 || options.double_arc_threshold > 1.0)
    throw std::invalid_argument("OCPN double_arc_threshold must be in [0,1]");
  if (!std::isfinite(options.noise_threshold) || options.noise_threshold < 0.0 ||
      options.noise_threshold > 1.0)
    throw std::invalid_argument("OCPN noise_threshold must be in [0,1]");
  // Round DV: the public discovery reads the relations frame's activity
  // before the objects frame's type (SAW-net discovery flattens per type, see
  // discover_saw_nets).
  if (options.require_related_object_types)
    require_ocel_relation_column(log, options.activity_attribute.empty()
                                          ? std::string_view("ocel:activity")
                                          : std::string_view(options.activity_attribute));
  if (options.object_type_attribute.empty() || options.object_type_attribute == "ocel:type")
    require_ocel_object_column(log, "ocel:type");

  using Id = std::uint32_t;
  std::optional<Ocel> copy;
  if (!ocel_labels_are_canonical(options.activity_attribute, options.object_type_attribute))
    copy = project_ocpn_labels(log, options);
  const Ocel& projected = copy ? *copy : log;
  OcpnGraph result;
  result.annotated = options.annotated;
  const auto numbered = ocel_ids::relations_of(projected);
  const auto& ids = *numbered;
  const auto kept_sequences = ocel_ids::sequences_of(projected, ids);
  const auto& sequences = *kept_sequences;
  const auto objects_by_id = ocel_ids::by_id(ids.objects);
  const auto labels = [](const ocel_ids::PlaceTable& table) {
    std::vector<std::string> list;
    for (const auto place : ocel_ids::by_id(table)) list.emplace_back(table.id(place));
    return list;
  };
  ocel_ids::PlaceTable activity_names, type_names;
  std::vector<Id> row_activity;
  row_activity.reserve(projected.events.size());
  for (const auto& event : projected.events) row_activity.push_back(activity_names.add(event.activity));
  for (const auto& object : projected.objects) type_names.add(object.type);
  result.activities = labels(activity_names);
  result.object_types = labels(type_names);
  std::vector<Id> type_of(ids.objects.size());
  for (std::size_t place = 0; place < type_of.size(); ++place)
    type_of[place] = type_names.find(projected.objects[ids.object_row[place]].type);

  std::optional<ocdfg_index::Graph> annotations;
  // Preserve the object slots observed on each event.  The per-type nets
  // remain useful projections, while this relation map lets synchronized
  // playout bind one transition to the exact object types that co-occurred.
  // A type is variable for an activity when one of its events holds two or
  // more of the type's objects.
  const auto find_slots = [&] {
    std::vector<std::uint64_t> slots;  // the event's row and the type, once for each object of the event
    slots.reserve(sequences.relation.size());
    for (std::size_t object = 0; object < type_of.size(); ++object)
      for (auto i = sequences.start[object]; i < sequences.start[object + 1]; ++i) {
        const auto event = ids.event_of[sequences.relation[i]];
        if (i == sequences.start[object] || event != ids.event_of[sequences.relation[i - 1]])
          slots.push_back((std::uint64_t{ids.event_row[event]} << 32) | type_of[object]);
      }
    detail::sort_in_parallel(slots, std::less<>{});
    std::map<std::pair<std::string_view, std::string_view>, bool> variable;
    std::unordered_map<std::uint64_t, bool*> known;  // by activity and type
    for (std::size_t i = 0; i < slots.size();) {
      auto next = i + 1;
      while (next < slots.size() && slots[next] == slots[i]) ++next;
      const auto activity = row_activity[slots[i] >> 32];
      const auto type = static_cast<Id>(slots[i]);
      auto*& flag = known[(std::uint64_t{activity} << 32) | type];
      if (!flag) flag = &variable[{activity_names.id(activity), type_names.id(type)}];
      if (next - i > 1) *flag = true;
      i = next;
    }
    for (const auto& [names, several] : variable)
      (several ? result.activity_variable_object_types
               : result.activity_object_types)[std::string(names.first)]
          .emplace_back(names.second);
  };
  const auto annotate = [&] {
    OcdfgDiscoveryOptions untimed;
    untimed.compute_edges_performance = false;
    std::optional<Ocel> relabelled;
    auto discovered = discover_ocdfg(projected, untimed, relabelled);
    annotations = std::move(std::get<ocdfg_index::Graph>(discovered));
    if (options.annotation_counts_only) {
      std::ostringstream out;
      write_ocdfg_summary(out, *annotations);
      result.annotation_counts_json = out.str();
    } else {
      result.annotations = ocdfg_index::with_ids(*annotations);
    }
  };
  detail::in_parallel_tasks(options.annotated ? 2 : 1, sequences.relation.size(), 20000, [&](std::size_t i) { i == 0 ? find_slots() : annotate(); });
  if (options.require_related_object_types) {
    // Round EP: pm4py's KeyError on such a type (observed black-box, probe
    // ep wip/k3.py: an OCEL CSV's type whose objects are listed but not
    // related); pm4py's types come in a set's order, so which type follows
    // the hash seed (declared): native names the first by name.
    std::vector<bool> related(type_names.size());
    for (std::size_t object = 0; object < type_of.size(); ++object)
      if (sequences.start[object] != sequences.start[object + 1]) related[type_of[object]] = true;
    for (const auto& type : result.object_types)
      if (!related[type_names.find(type)])
        throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(type));
  }
  // Each type's log is flattened from the objects whose original type equals
  // the type label: with an object-type selector the selected labels name
  // the types, but the flattening still matches the canonical types.
  std::vector<std::vector<Id>> flattened_objects(type_names.size());  // places, by id
  for (const auto place : objects_by_id) {
    if (sequences.start[place] == sequences.start[place + 1]) continue;
    const auto type = type_names.find(log.objects[ids.object_row[place]].type);
    if (type != ocel_ids::kNoPlace) flattened_objects[type].push_back(place);
  }
  // Whether every object's events stand in the order of their times as the
  // events do, so that the classic miner needs no times.
  const bool in_time_order = options.mine_in_relation_order || [&] {
    std::optional<double> latest;
    for (const auto& event : projected.events) {
      const auto instant = parse_timestamp(event.timestamp);
      if (!instant || ocel_frame::nat_time_text(event.timestamp) || std::isnan(*instant) || (latest && *instant < *latest))
        return false;
      latest = instant;
    }
    return true;
  }();
  // The types are mined beside each other: what each one fills is made here.
  for (const auto& type : result.object_types) {
    result.petri_nets[type];
    if (options.diagnostics_with_token_based_replay) result.tbr_results[type];
    if (annotations && annotations->activities_ot.count(type) != 0) result.double_arcs_on_activity[type];
  }
  detail::in_parallel_tasks(result.object_types.size(), sequences.relation.size(), 20000, [&](std::size_t type_index) {
    const auto& type = result.object_types[type_index];
    OcpnTokenReplayDiagnostics* token_replay_diagnostics = nullptr;
    if (options.diagnostics_with_token_based_replay) {
      auto& diagnostics = result.tbr_results.at(type);
      diagnostics.enabled = true;
      token_replay_diagnostics = &diagnostics;
    }
    // Each relation row of an object of the type is one event of its trace
    // (an event related twice to one object appears twice), as the
    // reference's flattening keeps every relation row (round BZ). The
    // flattened traces list an object's rows in event order (the events
    // frame's order, which the readers sort by time); the IMd edges, the
    // replay diagnostics and SAW discovery read them so, the classic miner
    // sorts them by time. The IMd graph takes its start and end activities
    // from each object's first and last relation row instead, like the OCDFG
    // (observed black-box: the orders differ at instants whose relations an
    // OCEL SQLite file lists in another order, and on logs whose events are
    // not in time order).
    const auto& objects = flattened_objects[type_names.find(type)];
    // The miner reads activities only; the replay and the sorting by time
    // read the whole events.
    const bool whole_events = !in_time_order || token_replay_diagnostics != nullptr;
    // Round OL: then each way through the steps is told once, with how many
    // objects took it (an event for each relation of 4.5 million took 1.5 GB
    // and most of the time).
    const bool ways_only = !whole_events && options.variant == OcpnInductiveVariant::kLog;
    EventLog flattened;
    InductiveMinerVariantLog ways;
    if (ways_only) {
      std::unordered_map<std::string, std::size_t> known;  // by the numbers of the steps' activities
      std::string steps;
      for (const auto place : objects) {
        steps.clear();
        for (auto i = sequences.start[place]; i < sequences.start[place + 1]; ++i) {
          const Id activity = row_activity[ids.event_row[ids.event_of[sequences.relation[i]]]];
          steps.append(reinterpret_cast<const char*>(&activity), sizeof activity);
        }
        const auto [way, added] = known.try_emplace(steps, ways.size());
        if (!added) {
          ++ways[way->second].count;
          continue;
        }
        auto& activities = ways.emplace_back().activities;
        activities.reserve(steps.size() / sizeof(Id));
        for (auto i = sequences.start[place]; i < sequences.start[place + 1]; ++i)
          activities.push_back(projected.events[ids.event_row[ids.event_of[sequences.relation[i]]]].activity);
      }
    } else {
      flattened.traces.reserve(objects.size());
      for (const auto place : objects) {
        Trace trace;
        trace.case_id = std::string(ids.objects.id(place));
        trace.events.reserve(sequences.start[place + 1] - sequences.start[place]);
        for (auto i = sequences.start[place]; i < sequences.start[place + 1]; ++i) {
          const auto row = ids.event_row[ids.event_of[sequences.relation[i]]];
          const auto& event = projected.events[row];
          if (whole_events) trace.events.push_back(Event{trace.case_id, event.activity, event.timestamp, {}, row, {}, {}});
          else trace.events.push_back(Event{{}, event.activity, {}, {}, row, {}, {}});
        }
        flattened.traces.push_back(std::move(trace));
      }
    }
    std::optional<EventLog> before_sorting;
    // Round EH: events with a NaT time go after the dated ones, in relation
    // order, as pandas sorts NaT last (observed black-box).
    if (!in_time_order) {
      before_sorting = flattened;
      for (auto& trace : flattened.traces) {
        const auto undated = std::stable_partition(
            trace.events.begin(), trace.events.end(),
            [](const Event& event) { return !ocel_frame::nat_time_text(event.timestamp); });
        std::vector<Event> dated(std::make_move_iterator(trace.events.begin()),
                                 std::make_move_iterator(undated));
        order_events_by_time(dated);
        std::move(trace.events.begin() + (undated - trace.events.begin()), trace.events.end(),
                  std::back_inserter(dated));
        trace.events = std::move(dated);
      }
    }
    const EventLog& replay_flattened = before_sorting ? *before_sorting : flattened;

    InductiveMinerOptions miner_options;
    miner_options.noise_threshold = options.noise_threshold;
    miner_options.disable_fallthroughs = options.disable_fallthroughs;
    miner_options.disable_strict_sequence_cut =
        options.disable_strict_sequence_cut;
    miner_options.variant = options.variant == OcpnInductiveVariant::kDfg
                                ? InductiveMinerVariant::kDfg
                                : InductiveMinerVariant::kLog;
    if (options.variant == OcpnInductiveVariant::kDfg && !flattened.traces.empty()) {
      std::set<std::string> alphabet;
      for (const auto& trace : flattened.traces)
        for (const auto& event : trace.events) alphabet.insert(event.activity);
      const std::vector<std::string> names(alphabet.begin(), alphabet.end());
      std::map<std::string, std::size_t> activity_ids;
      for (std::size_t id = 0; id < names.size(); ++id) activity_ids.emplace(names[id], id);
      std::map<std::pair<std::size_t, std::size_t>, std::uint64_t> edge_counts;
      std::vector<std::uint64_t> starts(names.size(), 0), ends(names.size(), 0);
      for (const auto& trace : replay_flattened.traces)
        for (std::size_t i = 1; i < trace.events.size(); ++i)
          ++edge_counts[{activity_ids.at(trace.events[i - 1].activity), activity_ids.at(trace.events[i].activity)}];
      for (const auto place : objects) {
        const auto [first, last] = std::minmax_element(sequences.relation.begin() + sequences.start[place],
                                                       sequences.relation.begin() + sequences.start[place + 1]);
        ++starts[activity_ids.at(projected.events[ids.event_row[ids.event_of[*first]]].activity)];
        ++ends[activity_ids.at(projected.events[ids.event_row[ids.event_of[*last]]].activity)];
      }
      std::vector<DirectlyFollowsEdge> edges;
      for (const auto& [pair, count] : edge_counts) edges.push_back({pair.first, pair.second, count});
      const auto graph = DirectlyFollowsGraph::from_frequencies(names, edges, starts, ends);
      result.petri_nets[type] = process_tree_reference_net(discover_process_tree(graph, miner_options));
    } else {
      result.petri_nets[type] = process_tree_reference_net(
          ways_only ? discover_process_tree(ways, miner_options)
                    : detail::discover_process_tree_view_prepared(flattened, miner_options));
    }

    if (token_replay_diagnostics != nullptr) {
      const auto replay = replay_token_diagnostics(
          replay_flattened, result.petri_nets.at(type));
      token_replay_diagnostics->trace_count = replay.trace_count;
      token_replay_diagnostics->fitting_traces = replay.fitting_traces;
      token_replay_diagnostics->transition_activations =
          std::move(replay.transition_activations);
      token_replay_diagnostics->places.reserve(replay.places.size());
      for (const auto& place : replay.places) {
        token_replay_diagnostics->places.push_back(
            {place.missing, place.remaining, place.consumed, place.produced});
      }
    }

    if (annotations) {
      const auto type_it = annotations->activities_ot.find(type);
      if (type_it != annotations->activities_ot.end()) {
        for (const auto& [activity, metric] : type_it->second) {
          std::vector<Id> events;
          events.reserve(metric.links.size());
          for (const auto& [event, object] : metric.links) events.push_back(event);
          std::sort(events.begin(), events.end());
          std::size_t single_events = 0;
          for (std::size_t i = 0; i < events.size(); ++i)
            if ((i == 0 || events[i - 1] != events[i]) && (i + 1 == events.size() || events[i + 1] != events[i]))
              ++single_events;
          const double ratio = metric.events.empty()
                                   ? 0.0
                                   : static_cast<double>(single_events) /
                                         static_cast<double>(metric.events.size());
          result.double_arcs_on_activity[type][activity] =
              ratio <= options.double_arc_threshold;
        }
      }
    }
  });
  return result;
}

namespace {

void write_ocpn_annotation_fields(std::ostringstream& out,
                                  const OcdfgGraph& graph) {
  const auto performance_number = [&](double value) {
    if (value == 0.0 && std::signbit(value)) out << "-0.0";
    else out << std::setprecision(std::numeric_limits<double>::max_digits10) << value;
  };
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto activity_metric = [&](const OcdfgActivityMetric& metric) {
    out << "{\"events\":";
    strings(metric.events);
    out << ",\"unique_objects\":";
    strings(metric.unique_objects);
    out << ",\"event_objects\":[";
    for (std::size_t i = 0; i < metric.event_objects.size(); ++i) {
      if (i != 0) out << ',';
      out << '[';
      write_string(out, metric.event_objects[i].first);
      out << ',';
      write_string(out, metric.event_objects[i].second);
      out << ']';
    }
    out << "],\"total_objects\":[";
    const auto& total_objects = metric.total_objects.empty()
                                    ? metric.event_objects
                                    : metric.total_objects;
    for (std::size_t i = 0; i < total_objects.size(); ++i) {
      if (i != 0) out << ',';
      out << '[';
      write_string(out, total_objects[i].first);
      out << ',';
      write_string(out, total_objects[i].second);
      out << ']';
    }
    out << "]}";
  };
  const auto activity_map = [&](const auto& metrics) {
    out << '{';
    bool first = true;
    for (const auto& [activity_name, metric] : metrics) {
      if (!first) out << ',';
      first = false;
      write_string(out, activity_name);
      out << ':';
      activity_metric(metric);
    }
    out << '}';
  };
  const auto nested_activity_map = [&](const auto& metrics) {
    out << '{';
    bool first_type = true;
    for (const auto& [object_type_name, activities_for_type] : metrics) {
      if (!first_type) out << ',';
      first_type = false;
      write_string(out, object_type_name);
      out << ':';
      activity_map(activities_for_type);
    }
    out << '}';
  };

  out << "\"activities_indep\":";
  activity_map(graph.activities_indep);
  out << ",\"activities_ot\":";
  nested_activity_map(graph.activities_ot);
  out << ",\"start_activities\":";
  nested_activity_map(graph.start_activities);
  out << ",\"end_activities\":";
  nested_activity_map(graph.end_activities);
  out << ",\"edges\":{";
  bool first_type = true;
  for (const auto& [object_type_name, edges_for_type] : graph.edges) {
    if (!first_type) out << ',';
    first_type = false;
    write_string(out, object_type_name);
    out << ":{";
    bool first_edge = true;
    std::set<std::string> used_keys;
    for (const auto& [activity_pair, edge] : edges_for_type) {
      if (!first_edge) out << ',';
      first_edge = false;
      write_string(out, ocdfg_edge_key(used_keys, activity_pair.first, activity_pair.second));
      out << ":{\"source_activity\":";
      write_string(out, activity_pair.first);
      out << ",\"target_activity\":";
      write_string(out, activity_pair.second);
      out << ",\"event_couples\":[";
      for (std::size_t i = 0; i < edge.event_couples.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, edge.event_couples[i].first);
        out << ',';
        write_string(out, edge.event_couples[i].second);
        out << ']';
      }
      out << "],\"event_pairs\":[";
      for (std::size_t i = 0; i < edge.event_couples.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, edge.event_couples[i].first);
        out << ',';
        write_string(out, edge.event_couples[i].second);
        out << ']';
      }
      out << "],\"unique_objects\":";
      strings(edge.unique_objects);
      out << ",\"event_objects\":[";
      for (std::size_t i = 0; i < edge.event_objects.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, std::get<0>(edge.event_objects[i]));
        out << ',';
        write_string(out, std::get<1>(edge.event_objects[i]));
        out << ',';
        write_string(out, std::get<2>(edge.event_objects[i]));
        out << ']';
      }
      out << "],\"total_objects\":[";
      const auto& total_objects = edge.total_objects.empty()
                                      ? edge.event_objects
                                      : edge.total_objects;
      for (std::size_t i = 0; i < total_objects.size(); ++i) {
        if (i != 0) out << ',';
        out << '[';
        write_string(out, std::get<0>(total_objects[i]));
        out << ',';
        write_string(out, std::get<1>(total_objects[i]));
        out << ',';
        write_string(out, std::get<2>(total_objects[i]));
        out << ']';
      }
      out << ']';
      out << ",\"performance\":[";
      for (std::size_t i = 0; i < edge.performance.size(); ++i) {
        if (i != 0) out << ',';
        performance_number(edge.performance[i]);
      }
      out << "],\"performance_event_couples\":[";
      for (std::size_t i = 0; i < edge.performance_event_couples.size(); ++i) {
        if (i != 0) out << ',';
        performance_number(edge.performance_event_couples[i]);
      }
      out << "],\"performance_total_objects\":[";
      for (std::size_t i = 0; i < edge.performance_total_objects.size(); ++i) {
        if (i != 0) out << ',';
        performance_number(edge.performance_total_objects[i]);
      }
      out << "]}";
    }
    out << '}';
  }
  out << "},\"performance_computed\":"
      << (graph.performance_computed ? "true" : "false");
}

}  // namespace

std::string serialize_ocpn_json(const OcpnGraph& graph) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto numbers = [&](const std::vector<std::size_t>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      out << values[i];
    }
    out << ']';
  };
  out << "{\"activities\":";
  strings(graph.activities);
  out << ",\"object_types\":";
  strings(graph.object_types);
  out << ",\"activity_object_types\":{";
  bool first_activity_binding = true;
  for (const auto& [activity, types] : graph.activity_object_types) {
    if (!first_activity_binding) out << ',';
    first_activity_binding = false;
    write_string(out, activity);
    out << ':';
    strings(types);
  }
  out << "},\"activity_variable_object_types\":{";
  bool first_variable_activity = true;
  for (const auto& [activity, types] : graph.activity_variable_object_types) {
    if (!first_variable_activity) out << ',';
    first_variable_activity = false;
    write_string(out, activity);
    out << ':';
    strings(types);
  }
  out << "},\"petri_nets\":{";
  bool first_type = true;
  for (const auto& [type, net] : graph.petri_nets) {
    if (!first_type) out << ',';
    first_type = false;
    write_string(out, type);
    out << ":{\"place_count\":" << net.place_count()
        << ",\"source\":" << net.source() << ",\"sink\":"
        << net.sink() << ",\"activities\":";
    strings(net.activities());
    out << ",\"transitions\":[";
    for (std::size_t index = 0; index < net.transitions().size(); ++index) {
      if (index != 0) out << ',';
      const auto& transition = net.transitions()[index];
      out << "{\"activity\":";
      if (transition.activity) out << *transition.activity;
      else out << "null";
      out << ",\"inputs\":";
      numbers(transition.inputs);
      out << ",\"outputs\":";
      numbers(transition.outputs);
      out << '}';
    }
    out << "]}";
  }
  out << "},\"double_arcs_on_activity\":{";
  first_type = true;
  for (const auto& [type, activities] : graph.double_arcs_on_activity) {
    if (!first_type) out << ',';
    first_type = false;
    write_string(out, type);
    out << ":{";
    bool first_activity = true;
    for (const auto& [activity, is_double] : activities) {
      if (!first_activity) out << ',';
      first_activity = false;
      write_string(out, activity);
      out << ':' << (is_double ? "true" : "false");
    }
    out << '}';
  }
  out << "},\"tbr_results\":{";
  bool first_diagnostic_type = true;
  for (const auto& [type, diagnostic] : graph.tbr_results) {
    if (!diagnostic.enabled) continue;
    if (!first_diagnostic_type) out << ',';
    first_diagnostic_type = false;
    write_string(out, type);
    out << ":{";
    out << "\"enabled\":" << (diagnostic.enabled ? "true" : "false")
        << ",\"trace_count\":" << diagnostic.trace_count
        << ",\"fitting_traces\":" << diagnostic.fitting_traces
        << ",\"places\":[";
    for (std::size_t place = 0; place < diagnostic.places.size(); ++place) {
      if (place != 0) out << ',';
      const auto& counts = diagnostic.places[place];
      out << "{\"m\":" << counts.missing
          << ",\"r\":" << counts.remaining
          << ",\"c\":" << counts.consumed
          << ",\"p\":" << counts.produced << '}';
    }
    out << "],\"transition_activations\":[";
    for (std::size_t transition = 0;
         transition < diagnostic.transition_activations.size(); ++transition) {
      if (transition != 0) out << ',';
      out << diagnostic.transition_activations[transition];
    }
    out << "]}";
  }
  out << "},\"annotations\":";
  if (graph.annotated && !graph.annotation_counts_json.empty()) {
    out << graph.annotation_counts_json;
  } else if (graph.annotated) {
    out << '{';
    write_ocpn_annotation_fields(out, graph.annotations);
    out << '}';
  } else {
    out << "null";
  }
  out << '}';
  return out.str();
}

namespace {
// An event time as the reference prints its pandas Timestamp (str): UTC with
// "+00:00", fraction digits as stored (round BX). Round EH: in the column's
// offset when every time shares one non-zero offset (an OCEL CSV or SQLite
// import: pandas keeps that fixed offset as the column's zone, observed
// black-box), see ocel_frame::shared_nonzero_offset.
std::string description_time(const std::string& text, std::optional<std::int32_t> frame_offset) {
  // Round EG: a NaT time (an OCEL 2.0 SQLite '' or NULL) prints "NaT".
  if (ocel_frame::nat_time_text(text)) return "NaT";
  auto parsed = parse_timestamp_exact(text);
  if (!parsed) return text;
  if (!parsed->timezone_aware) return python::timestamp_str(*parsed);
  if (!frame_offset) return frame_times::utc_text(*parsed);
  parsed->offset_minutes = *frame_offset;
  return python::timestamp_str(*parsed);
}
}  // namespace

OcelTupleDescription describe_ocel_tuples(const Ocel& log,
                                           const OcelDescriptionOptions& options) {
  // Round DT: the reference selects the objects frame's id and type.
  require_ocel_object_columns(log);
  // Round DV: then it sorts the relations by their time.
  require_ocel_relation_column(log, "ocel:timestamp");
  // Round FD: and reads their activity (a temporary column may drop it).
  require_ocel_relation_column(log, "ocel:activity");
  OcelTupleDescription result;
  result.includes_timestamps = options.include_timestamps;
  // Events and objects by their ids' places (round MU: maps of the ids and a
  // time read again for each comparison took 5 s with 111,000 events).
  const auto numbered = ocel_ids::relations_of(log);
  const auto& places = *numbered;
  const auto event_at = [&](std::uint32_t place) -> const OcelEvent& { return log.events[places.event_row[place]]; };
  std::vector<std::vector<std::uint32_t>> related_by_event(places.events.size());
  std::vector<std::vector<std::uint32_t>> events_by_object(places.objects.size());
  for (std::size_t row = 0; row < log.relations.size(); ++row) {
    if (!places.listed(row)) continue;
    related_by_event[places.event_of[row]].push_back(places.object_of[row]);
    events_by_object[places.object_of[row]].push_back(places.event_of[row]);
  }
  // Round EL: a raw time column (OcelRawTime) raises at the first object's
  // lifecycle, its last event's timestamp() taken first, with or without
  // the times in the text (observed black-box); round EM: its last event
  // with a time, as groupby's last() skips the missing ones (probe em
  // s54_0163).
  if (ocel_raw_event_times(log))
    for (const auto& object : log.objects)
      if (const auto& found = events_by_object[places.objects.find(object.id)]; !found.empty()) {
        auto kind = event_at(found.back()).raw_time;
        for (auto place = found.rbegin(); place != found.rend(); ++place)
          if (const auto own = event_at(*place).raw_time; !ocel_raw_time_missing(own)) {
            kind = own;
            break;
          }
        throw std::invalid_argument(std::string("AttributeError: '") + ocel_raw_time_type(kind) +
                                    "' object has no attribute 'timestamp'");
      }
  // Related objects sort by id; a repeated event_object row lists its
  // object again ("o1, o1"), as pm4py keeps the rows (round CA).
  {
    const auto order = ocel_ids::by_id(places.objects);
    std::vector<std::uint32_t> rank(order.size());
    for (std::size_t at = 0; at < order.size(); ++at) rank[order[at]] = static_cast<std::uint32_t>(at);
    for (auto& objects : related_by_event)
      std::sort(objects.begin(), objects.end(), [&](std::uint32_t left, std::uint32_t right) { return rank[left] < rank[right]; });
  }
  // Events order by their exact instant (nanoseconds apart sort apart, round
  // BX), then activity and id.
  std::vector<std::optional<ParsedExactTimestamp>> instants(places.events.size());
  std::vector<char> nat(places.events.size());
  for (std::uint32_t place = 0; place < instants.size(); ++place) {
    instants[place] = parse_timestamp_exact(event_at(place).timestamp);
    nat[place] = ocel_frame::nat_time_text(event_at(place).timestamp) ? 1 : 0;
  }
  const auto event_less = [&](std::uint32_t left_place, std::uint32_t right_place) {
    const auto& left = event_at(left_place);
    const auto& right = event_at(right_place);
    const auto& left_time = instants[left_place];
    const auto& right_time = instants[right_place];
    if (left_time && right_time && (left_time->seconds != right_time->seconds ||
                                    left_time->nanoseconds != right_time->nanoseconds))
      return left_time->seconds != right_time->seconds ? left_time->seconds < right_time->seconds
                                                       : left_time->nanoseconds < right_time->nanoseconds;
    // Round EG: a NaT time sorts after every time (pandas puts NaT last);
    // two NaT times tie.
    if (nat[left_place] != nat[right_place]) return nat[right_place] != 0;
    // Round EF: one instant spelled two ways (a classic JSON with "Z" and
    // "+00:00" times) is one time; only unreadable texts order as texts.
    if (!nat[left_place] && !(left_time && right_time) && left.timestamp != right.timestamp)
      return left.timestamp < right.timestamp;
    if (left.activity != right.activity)
      return left.activity < right.activity;
    return left.id < right.id;
  };
  auto event_order = ocel_ids::by_id(places.events);
  std::sort(event_order.begin(), event_order.end(), event_less);
  // Round EG: the reference takes every object's lifecycle from its
  // events' times first (with timestamps or without): NaT times are left
  // out, and an object whose events all have one raises, before the lookups
  // below (observed black-box).
  for (const auto& object_events : events_by_object)
    if (!object_events.empty() &&
        std::all_of(object_events.begin(), object_events.end(), [&](std::uint32_t place) { return nat[place] != 0; }))
      throw std::invalid_argument(ocel_frame::nat_timestamp_error(log));
  // Round EF: the reference looks every event up among the related objects,
  // in this order, so an event without relations (kept by a CSV import or a
  // classic JSON whose objects frame dropped its objects) raises KeyError
  // with its id; with timestamps, so does an object without events, the
  // first by id, after the events (observed black-box).
  for (const auto place : event_order)
    if (related_by_event[place].empty())
      throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(event_at(place).id));
  if (options.include_timestamps) {
    std::vector<std::string> unrelated_objects;
    for (const auto& object : log.objects)
      if (events_by_object[places.objects.find(object.id)].empty()) unrelated_objects.push_back(object.id);
    if (!unrelated_objects.empty())
      throw std::invalid_argument(
          "KeyError: " + ocel_frame::python_str_repr(
                             *std::min_element(unrelated_objects.begin(), unrelated_objects.end())));
  }
  const auto frame_offset = [&] {
    std::vector<std::string_view> texts;
    texts.reserve(log.events.size());
    for (const auto& event : log.events) texts.push_back(event.timestamp);
    return ocel_frame::shared_nonzero_offset(texts);
  }();
  result.event_count = event_order.size();
  if (options.row_limit && *options.row_limit < event_order.size()) event_order.resize(*options.row_limit);
  for (const auto place : event_order) {
    const auto& event = event_at(place);
    OcelTupleEventDescription description;
    description.activity = event.activity;
    description.related_objects.reserve(related_by_event[place].size());
    for (const auto object : related_by_event[place])
      description.related_objects.emplace_back(places.objects.id(object));
    if (options.include_timestamps) description.timestamp = description_time(event.timestamp, frame_offset);
    result.events.push_back(std::move(description));
  }

  for (auto& object_events : events_by_object) {
    std::sort(object_events.begin(), object_events.end(), event_less);
    object_events.erase(std::unique(object_events.begin(), object_events.end()),
                        object_events.end());
  }
  for (const auto& object : log.objects) {
    OcelTupleObjectDescription description;
    description.id = object.id;
    description.type = object.type;
    if (options.include_timestamps) {
      const auto& own = events_by_object[places.objects.find(object.id)];
      if (!own.empty()) {
        // NaT times sort last and stay out of the lifecycle (round EG).
        const auto timed_end = std::find_if(own.begin(), own.end(), [&](std::uint32_t place) { return nat[place] != 0; });
        const auto first = own.front(), last = *std::prev(timed_end);
        description.lifecycle_start = description_time(event_at(first).timestamp, frame_offset);
        description.lifecycle_end = description_time(event_at(last).timestamp, frame_offset);
        const auto& start = instants[first];
        const auto& end = instants[last];
        if (!start || !end)
          throw std::invalid_argument("OCEL description requires valid timestamps");
        // end.timestamp() - start.timestamp(): epoch seconds rounded to the
        // microsecond (round BX, observed black-box).
        description.lifecycle_seconds = frame_times::epoch_seconds(*end) - frame_times::epoch_seconds(*start);
        description.has_lifecycle = true;
      }
    }
    result.objects.push_back(std::move(description));
  }
  std::sort(result.objects.begin(), result.objects.end(),
            [](const auto& left, const auto& right) { return left.id < right.id; });
  result.object_count = result.objects.size();
  if (options.row_limit && *options.row_limit < result.objects.size()) result.objects.resize(*options.row_limit);
  return result;
}

std::string describe_ocel_text(const Ocel& log,
                               const OcelDescriptionOptions& options) {
  return describe_ocel_text(describe_ocel_tuples(log, options));
}

std::string describe_ocel_text(const OcelTupleDescription& description) {
  std::ostringstream out;
  out << "\n\nevents:\n";
  for (const auto& event : description.events) {
    out << '\n' << event.activity << " ( related objects: ";
    for (std::size_t index = 0; index < event.related_objects.size(); ++index) {
      if (index != 0) out << ", ";
      out << event.related_objects[index];
    }
    out << " ) ";
    if (description.includes_timestamps)
      out << " timestamp: " << event.timestamp;
  }
  out << "\n\nobjects:\n";
  for (const auto& object : description.objects) {
    out << '\n' << object.id << " object type: " << object.type;
    if (description.includes_timestamps && object.has_lifecycle) {
      out << " ( lifecycle start: " << object.lifecycle_start
          << " ; lifecycle end: " << object.lifecycle_end
          << " ; lifecycle duration: "
          << ocel_frame::float_repr(object.lifecycle_seconds) << " )";
    }
  }
  return out.str();
}

std::string serialize_ocel_description_json(
    const OcelTupleDescription& description) {
  std::ostringstream out;
  out << "{\"includes_timestamps\":"
      << (description.includes_timestamps ? "true" : "false")
      << ",\"events\":[";
  for (std::size_t index = 0; index < description.events.size(); ++index) {
    if (index != 0) out << ',';
    const auto& event = description.events[index];
    out << "{\"activity\":";
    write_string(out, event.activity);
    out << ",\"related_objects\":[";
    for (std::size_t object_index = 0;
         object_index < event.related_objects.size(); ++object_index) {
      if (object_index != 0) out << ',';
      write_string(out, event.related_objects[object_index]);
    }
    out << "]";
    if (description.includes_timestamps) {
      out << ",\"timestamp\":";
      write_string(out, event.timestamp);
    }
    out << '}';
  }
  out << "],\"objects\":[";
  for (std::size_t index = 0; index < description.objects.size(); ++index) {
    if (index != 0) out << ',';
    const auto& object = description.objects[index];
    out << "{\"id\":";
    write_string(out, object.id);
    out << ",\"type\":";
    write_string(out, object.type);
    out << ",\"has_lifecycle\":"
        << (object.has_lifecycle ? "true" : "false");
    if (description.includes_timestamps) {
      out << ",\"lifecycle_start\":";
      write_string(out, object.lifecycle_start);
      out << ",\"lifecycle_end\":";
      write_string(out, object.lifecycle_end);
      out << ",\"lifecycle_seconds\":" << std::setprecision(17)
          << object.lifecycle_seconds;
    }
    out << '}';
  }
  out << "]}";
  return out.str();
}

const char* ocel_description_variant_name(OcelDescriptionVariant variant) {
  switch (variant) {
    case OcelDescriptionVariant::kVariant1: return "VARIANT1";
    case OcelDescriptionVariant::kVariant2: return "VARIANT2";
  }
  throw std::invalid_argument("OCEL description variant is invalid");
}

std::string serialize_ocel_description_json(
    const Ocel& log, OcelDescriptionVariant variant,
    const OcelDescriptionOptions& options) {
  if (variant != OcelDescriptionVariant::kVariant1 &&
      variant != OcelDescriptionVariant::kVariant2)
    throw std::invalid_argument("OCEL description variant is invalid");
  return serialize_ocel_description_json(describe_ocel_tuples(log, options), variant,
                                         options.row_limit ? std::min(*options.row_limit, log.events.size()) : log.events.size(),
                                         options.row_limit ? std::min(*options.row_limit, log.objects.size()) : log.objects.size());
}

std::string serialize_ocel_description_json(
    const OcelTupleDescription& description, OcelDescriptionVariant variant,
    std::size_t event_count, std::size_t object_count) {
  std::ostringstream out;
  out << "{\"family\":\"OCEL_DESCRIPTION\",\"variant\":\""
      << ocel_description_variant_name(variant)
      << "\",\"includes_timestamps\":"
      << (description.includes_timestamps ? "true" : "false")
      << ",\"event_count\":" << event_count
      << ",\"object_count\":" << object_count;
  if (variant == OcelDescriptionVariant::kVariant1) {
    out << ",\"text\":";
    write_string(out, describe_ocel_text(description));
    out << '}';
    return out.str();
  }
  out << ",\"events\":[";
  for (std::size_t index = 0; index < description.events.size(); ++index) {
    if (index != 0) out << ',';
    const auto& event = description.events[index];
    out << '[';
    write_string(out, event.activity);
    for (const auto& object : event.related_objects) {
      out << ',';
      write_string(out, object);
    }
    if (description.includes_timestamps) {
      out << ',';
      write_string(out, event.timestamp);
    }
    out << ']';
  }
  out << "],\"event_object_counts\":[";
  for (std::size_t index = 0; index < description.events.size(); ++index) {
    if (index != 0) out << ',';
    out << description.events[index].related_objects.size();
  }
  out << "],\"objects\":[";
  for (std::size_t index = 0; index < description.objects.size(); ++index) {
    if (index != 0) out << ',';
    const auto& object = description.objects[index];
    out << '[';
    write_string(out, object.id);
    out << ',';
    write_string(out, object.type);
    if (description.includes_timestamps) {
      out << ',' << (object.has_lifecycle ? "true" : "false");
      out << ',';
      write_string(out, object.lifecycle_start);
      out << ',';
      write_string(out, object.lifecycle_end);
      out << ',' << std::setprecision(17) << object.lifecycle_seconds;
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

namespace {

double conformance_count_ratio(std::size_t numerator, std::size_t denominator) {
  if (denominator == 0) throw std::domain_error("ZeroDivisionError: division by zero");
  constexpr std::uint64_t exact_double_limit = std::uint64_t{1} << 53;
  if (numerator <= exact_double_limit && denominator <= exact_double_limit)
    return static_cast<double>(numerator) / static_cast<double>(denominator);

  // Round the integer quotient itself. Converting the operands separately
  // can lose a one-event difference or change the last bit of the ratio.
  const std::uint64_t divisor = denominator;
  const std::uint64_t quotient = numerator / divisor;
  std::uint64_t remainder = numerator % divisor;
  const auto next_bit = [&]() {
    // Double the remainder without overflowing a full-width counter.
    const bool bit = remainder >= divisor - remainder;
    remainder = bit ? remainder - (divisor - remainder) : remainder + remainder;
    return bit;
  };
  int exponent;
  std::uint64_t significand;
  if (quotient != 0) {
    exponent = static_cast<int>(std::bit_width(quotient)) - 1;
    if (exponent > 52) {
      const int shift = exponent - 52;
      significand = quotient >> shift;
      const auto discarded = quotient & ((std::uint64_t{1} << shift) - 1);
      const auto halfway = std::uint64_t{1} << (shift - 1);
      if (discarded > halfway ||
          (discarded == halfway && (remainder != 0 || (significand & 1))))
        ++significand;
      return std::ldexp(static_cast<double>(significand), exponent - 52);
    }
    significand = quotient;
    for (int i = exponent; i < 52; ++i)
      significand = (significand << 1) | next_bit();
  } else {
    if (numerator == 0) return 0.0;
    exponent = -1;
    while (!next_bit()) --exponent;
    significand = 1;
    for (int i = 0; i < 52; ++i)
      significand = (significand << 1) | next_bit();
  }
  if (remainder > divisor - remainder ||
      (remainder == divisor - remainder && (significand & 1)))
    ++significand;
  return std::ldexp(static_cast<double>(significand), exponent - 52);
}

double conformance_count_delta(std::size_t real, std::size_t normative) {
  return conformance_count_ratio(real >= normative ? real - normative
                                                   : normative - real,
                                 normative);
}

void write_conformance_number(std::ostringstream& out, double value) {
  if (!std::isfinite(value)) {
    out << "null";
    return;
  }
  // A bare -0 is an integer JSON token and discards the floating sign in
  // readers that distinguish integers from reals.
  if (value == 0.0 && std::signbit(value)) out << "-0.0";
  else out << std::setprecision(std::numeric_limits<double>::max_digits10) << value;
}

template <typename T>
std::vector<T> sorted_difference(const std::set<T>& left,
                                 const std::set<T>& right) {
  std::vector<T> result;
  std::set_difference(left.begin(), left.end(), right.begin(), right.end(),
                      std::back_inserter(result));
  return result;
}

std::map<std::pair<std::string, std::string>, std::size_t> etot_frequencies(
    const EtotGraph& graph) {
  std::map<std::pair<std::string, std::string>, std::size_t> result;
  for (const auto& edge : graph.edges)
    result[{edge.activity, edge.object_type}] += edge.frequency;
  return result;
}

std::map<std::tuple<std::string, std::string, std::string>, std::size_t>
otg_frequencies(const OtgGraph& graph) {
  std::map<std::tuple<std::string, std::string, std::string>, std::size_t>
      result;
  for (const auto& edge : graph.edges)
    result[{edge.source_type, edge.relation, edge.target_type}] += edge.frequency;
  return result;
}

// What the comparison of two OC-DFGs counts: each activity's events, and each
// flow's distinct pairs of events, type by type (round OJ: counted from the
// graph of numbers, so that two logs are compared without a copy of their ids
// for every edge, which took 4 GB for 111,000 beside 665,000 events).
struct OcdfgMeasures {
  std::set<std::string> activities;
  std::map<std::string, std::size_t> events;
  std::map<std::pair<std::string, std::string>, std::size_t> flows;
};

OcdfgMeasures ocdfg_measures(const OcdfgGraph& graph) {
  OcdfgMeasures result;
  result.activities.insert(graph.activities.begin(), graph.activities.end());
  for (const auto& [activity, metric] : graph.activities_indep) result.events.emplace(activity, metric.events.size());
  for (const auto& [object_type, edges] : graph.edges)
    for (const auto& [flow, metric] : edges) result.flows[flow] += metric.event_couples.size();
  return result;
}

OcdfgMeasures ocdfg_measures(const Ocel& log, OcdfgDiscoveryOptions discovery) {
  // Round EI: pm4py's discover_ocdfg always measures the edges, which fails
  // on a time column of None (Ocel::none_event_times), so that log measures
  // them here too, to raise as pm4py does.
  discovery.compute_edges_performance = log.none_event_times || ocel_raw_event_times(log);  // round EL: raw too
  std::optional<Ocel> projected;
  const auto graph = discover_ocdfg(log, discovery, projected);
  if (const auto* with_ids = std::get_if<OcdfgGraph>(&graph)) return ocdfg_measures(*with_ids);
  const auto& numbers = std::get<ocdfg_index::Graph>(graph);
  OcdfgMeasures result;
  result.activities.insert(numbers.activities.begin(), numbers.activities.end());
  for (const auto& [activity, metric] : numbers.activities_indep) result.events.emplace(activity, metric.events.size());
  for (const auto& [object_type, edges] : numbers.edges)
    for (const auto& [flow, metric] : edges) result.flows[flow] += metric.couples.size();
  return result;
}

OcdfgDiscoveryOptions ocdfg_selectors(const OcdfgConformanceOptions& options) {
  OcdfgDiscoveryOptions discovery;
  discovery.activity_attribute = options.activity_attribute;
  discovery.object_type_attribute = options.object_type_attribute;
  return discovery;
}

}  // namespace

EtotConformanceResult compare_etot(const EtotGraph& real,
                                   const EtotGraph& normative,
                                   const EtotConformanceOptions& options) {
  const std::set<std::string> real_activities(real.activities.begin(),
                                               real.activities.end());
  const std::set<std::string> normative_activities(normative.activities.begin(),
                                                    normative.activities.end());
  const std::set<std::string> real_types(real.object_types.begin(),
                                         real.object_types.end());
  const std::set<std::string> normative_types(normative.object_types.begin(),
                                               normative.object_types.end());
  const auto real_frequency = etot_frequencies(real);
  const auto normative_frequency = etot_frequencies(normative);
  std::set<std::pair<std::string, std::string>> real_edges;
  std::set<std::pair<std::string, std::string>> normative_edges;
  for (const auto& [edge, frequency] : real_frequency) {
    (void)frequency;
    real_edges.insert(edge);
  }
  for (const auto& [edge, frequency] : normative_frequency) {
    (void)frequency;
    normative_edges.insert(edge);
  }

  EtotConformanceResult result;
  result.missing_activities = sorted_difference(normative_activities, real_activities);
  result.additional_activities = sorted_difference(real_activities, normative_activities);
  result.missing_object_types = sorted_difference(normative_types, real_types);
  result.additional_object_types = sorted_difference(real_types, normative_types);
  result.missing_edges = sorted_difference(normative_edges, real_edges);
  result.additional_edges = sorted_difference(real_edges, normative_edges);

  std::size_t relative_mismatches = 0;
  for (const auto& edge : normative_edges) {
    if (!real_edges.count(edge)) continue;
    const auto normative_count = normative_frequency.at(edge);
    const auto real_count = real_frequency.at(edge);
    const double delta = conformance_count_delta(real_count, normative_count);
    result.relative_frequency_delta[edge] = delta;
    if (delta > options.theta_relative) ++relative_mismatches;
  }

  const double normalizer =
      options.alpha * static_cast<double>(normative_activities.size() + normative_types.size()) +
      options.beta * static_cast<double>(normative_edges.size()) +
      options.gamma * static_cast<double>(normative_edges.size());
  if (normalizer == 0.0) {
    throw std::domain_error("ZeroDivisionError: division by zero");
  } else {
    const double numerator =
        options.alpha * static_cast<double>(result.missing_activities.size() +
                                            result.missing_object_types.size()) +
        options.beta * static_cast<double>(result.missing_edges.size()) +
        options.gamma * static_cast<double>(relative_mismatches);
    result.fitness = 1.0 - numerator / normalizer;
  }
  return result;
}

EtotConformanceResult compare_etot(const Ocel& real,
                                   const EtotGraph& normative,
                                   const EtotConformanceOptions& options) {
  return compare_etot(discover_etot_classic(real), normative, options);
}

OtgConformanceResult compare_otg(const OtgGraph& real,
                                  const OtgGraph& normative,
                                  const OtgConformanceOptions& options) {
  const std::set<std::string> real_types(real.object_types.begin(),
                                         real.object_types.end());
  const std::set<std::string> normative_types(normative.object_types.begin(),
                                               normative.object_types.end());
  const auto real_frequency = otg_frequencies(real);
  const auto normative_frequency = otg_frequencies(normative);
  std::set<std::tuple<std::string, std::string, std::string>> real_edges;
  std::set<std::tuple<std::string, std::string, std::string>> normative_edges;
  for (const auto& [edge, frequency] : real_frequency) {
    (void)frequency;
    real_edges.insert(edge);
  }
  for (const auto& [edge, frequency] : normative_frequency) {
    (void)frequency;
    normative_edges.insert(edge);
  }

  OtgConformanceResult result;
  result.missing_object_types = sorted_difference(normative_types, real_types);
  result.additional_object_types = sorted_difference(real_types, normative_types);
  result.missing_edges = sorted_difference(normative_edges, real_edges);
  result.additional_edges = sorted_difference(real_edges, normative_edges);
  std::size_t non_conforming = 0;
  for (const auto& edge : normative_edges) {
    if (!real_edges.count(edge)) continue;
    const auto normative_count = normative_frequency.at(edge);
    const auto real_count = real_frequency.at(edge);
    const double delta = normative_count == 0
                             ? std::numeric_limits<double>::infinity()
                             : conformance_count_delta(real_count, normative_count);
    const auto relation = std::get<1>(edge);
    const auto theta_it = options.theta_by_relation.find(relation);
    const double theta = theta_it == options.theta_by_relation.end()
                             ? options.theta
                             : theta_it->second;
    if (delta > theta) {
      result.non_conforming_edges[edge] = delta;
      ++non_conforming;
    }
  }
  const double normalizer =
      options.alpha * static_cast<double>(normative_types.size()) +
      options.beta * static_cast<double>(normative_edges.size()) +
      options.gamma * static_cast<double>(normative_edges.size());
  if (normalizer == 0.0) {
    throw std::domain_error("ZeroDivisionError: division by zero");
  } else {
    const double numerator =
        options.alpha * static_cast<double>(result.missing_object_types.size()) +
        options.beta * static_cast<double>(result.missing_edges.size()) +
        options.gamma * static_cast<double>(non_conforming);
    result.fitness = 1.0 - numerator / normalizer;
  }
  return result;
}

OtgConformanceResult compare_otg(const Ocel& real,
                                  const OtgGraph& normative,
                                  const OtgConformanceOptions& options) {
  return compare_otg(discover_otg_classic(real), normative, options);
}

static OcdfgConformanceResult compare_ocdfg_measures(const OcdfgMeasures& real, const OcdfgMeasures& normative,
                                                     const OcdfgConformanceOptions& options) {
  const auto& real_activities = real.activities;
  const auto& normative_activities = normative.activities;
  const auto flows = [](const OcdfgMeasures& measures) {
    std::set<std::pair<std::string, std::string>> result;
    for (const auto& [flow, count] : measures.flows) result.insert(flow);
    return result;
  };
  const auto real_flows = flows(real);
  const auto normative_flows = flows(normative);
  const auto measure = [](const auto& counts, const auto& key) {
    const auto found = counts.find(key);
    return found == counts.end() ? std::size_t{0} : found->second;
  };
  OcdfgConformanceResult result;
  result.missing_activities = sorted_difference(normative_activities, real_activities);
  result.additional_activities = sorted_difference(real_activities, normative_activities);
  result.missing_flows = sorted_difference(normative_flows, real_flows);
  result.additional_flows = sorted_difference(real_flows, normative_flows);

  std::set<std::string> all_activities = real_activities;
  all_activities.insert(normative_activities.begin(), normative_activities.end());
  std::size_t non_conforming_activities = 0;
  for (const auto& activity : all_activities) {
    const auto real_measure = measure(real.events, activity);
    const auto normative_measure = measure(normative.events, activity);
    const auto difference = static_cast<std::int64_t>(
        normative_measure >= real_measure ? normative_measure - real_measure
                                           : real_measure - normative_measure);
    result.activity_measure_differences[activity] = difference;
    if (static_cast<double>(difference) > options.theta_activity) {
      result.non_conforming_activities_in_measure.push_back(activity);
      ++non_conforming_activities;
    }
  }

  std::set<std::pair<std::string, std::string>> all_flows = real_flows;
  all_flows.insert(normative_flows.begin(), normative_flows.end());
  std::size_t non_conforming_flows = 0;
  for (const auto& flow : all_flows) {
    const auto real_measure = measure(real.flows, flow);
    const auto normative_measure = measure(normative.flows, flow);
    const auto difference = static_cast<std::int64_t>(
        normative_measure >= real_measure ? normative_measure - real_measure
                                           : real_measure - normative_measure);
    result.flow_measure_differences[flow] = difference;
    if (static_cast<double>(difference) > options.theta_flow) {
      result.non_conforming_flows_in_measure.push_back(flow);
      ++non_conforming_flows;
    }
  }

  const double normalizer =
      options.alpha * static_cast<double>(all_activities.size()) +
      options.beta * static_cast<double>(all_flows.size()) +
      options.gamma * static_cast<double>(all_activities.size()) +
      options.delta * static_cast<double>(all_flows.size());
  if (normalizer == 0.0) {
    result.fitness = 1.0;
  } else {
    const double numerator =
        options.alpha * static_cast<double>(result.missing_activities.size()) +
        options.beta * static_cast<double>(result.missing_flows.size()) +
        options.gamma * static_cast<double>(non_conforming_activities) +
        options.delta * static_cast<double>(non_conforming_flows);
    // Undefined weighted arithmetic clips to the lower bound as well.
    result.fitness = std::min(1.0, std::max(0.0, 1.0 - numerator / normalizer));
  }
  return result;
}

OcdfgConformanceResult compare_ocdfg(const OcdfgGraph& real, const OcdfgGraph& normative,
                                     const OcdfgConformanceOptions& options) {
  return compare_ocdfg_measures(ocdfg_measures(real), ocdfg_measures(normative), options);
}

OcdfgConformanceResult compare_ocdfg(const Ocel& real, const OcdfgGraph& normative,
                                     const OcdfgConformanceOptions& options) {
  return compare_ocdfg_measures(ocdfg_measures(real, {}), ocdfg_measures(normative), options);
}

OcdfgConformanceResult compare_ocdfg(const OcdfgGraph& real, const Ocel& normative,
                                     const OcdfgConformanceOptions& options) {
  return compare_ocdfg_measures(ocdfg_measures(real), ocdfg_measures(normative, ocdfg_selectors(options)), options);
}

OcdfgConformanceResult compare_ocdfg(const Ocel& real, const Ocel& normative,
                                     const OcdfgConformanceOptions& options) {
  const auto measured = ocdfg_measures(real, ocdfg_selectors(options));  // its errors come first
  return compare_ocdfg_measures(measured, ocdfg_measures(normative, ocdfg_selectors(options)), options);
}

std::string etot_conformance_json(const EtotConformanceResult& result) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto edges = [&](const auto& values) {
    out << '[';
    bool first = true;
    for (const auto& edge : values) {
      if (!first) out << ',';
      first = false;
      out << '[';
      write_string(out, edge.first);
      out << ',';
      write_string(out, edge.second);
      out << ']';
    }
    out << ']';
  };
  out << "{\"fitness\":";
  write_conformance_number(out, result.fitness);
  out << ",\"missing_activities\":";
  strings(result.missing_activities);
  out << ",\"additional_activities\":";
  strings(result.additional_activities);
  out << ",\"missing_object_types\":";
  strings(result.missing_object_types);
  out << ",\"additional_object_types\":";
  strings(result.additional_object_types);
  out << ",\"missing_edges\":";
  edges(result.missing_edges);
  out << ",\"additional_edges\":";
  edges(result.additional_edges);
  out << ",\"relative_frequency_delta\":[";
  bool first = true;
  for (const auto& [edge, delta] : result.relative_frequency_delta) {
    if (!first) out << ',';
    first = false;
    out << "{\"activity\":";
    write_string(out, edge.first);
    out << ",\"object_type\":";
    write_string(out, edge.second);
    out << ",\"delta\":";
    write_conformance_number(out, delta);
    out << '}';
  }
  out << "]}";
  return out.str();
}

std::string otg_conformance_json(const OtgConformanceResult& result) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto edges = [&](const auto& values) {
    out << '[';
    bool first = true;
    for (const auto& edge : values) {
      if (!first) out << ',';
      first = false;
      out << '[';
      write_string(out, std::get<0>(edge));
      out << ',';
      write_string(out, std::get<1>(edge));
      out << ',';
      write_string(out, std::get<2>(edge));
      out << ']';
    }
    out << ']';
  };
  out << "{\"fitness\":";
  write_conformance_number(out, result.fitness);
  out << ",\"missing_object_types\":";
  strings(result.missing_object_types);
  out << ",\"additional_object_types\":";
  strings(result.additional_object_types);
  out << ",\"missing_edges\":";
  edges(result.missing_edges);
  out << ",\"additional_edges\":";
  edges(result.additional_edges);
  out << ",\"non_conforming_edges\":[";
  bool first = true;
  for (const auto& [edge, delta] : result.non_conforming_edges) {
    if (!first) out << ',';
    first = false;
    out << "{\"source_type\":";
    write_string(out, std::get<0>(edge));
    out << ",\"relation\":";
    write_string(out, std::get<1>(edge));
    out << ",\"target_type\":";
    write_string(out, std::get<2>(edge));
    out << ",\"delta\":";
    write_conformance_number(out, delta);
    out << '}';
  }
  out << "]}";
  return out.str();
}

std::string ocdfg_conformance_json(const OcdfgConformanceResult& result) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  const auto strings = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i != 0) out << ',';
      write_string(out, values[i]);
    }
    out << ']';
  };
  const auto flows = [&](const auto& values) {
    out << '[';
    bool first = true;
    for (const auto& flow : values) {
      if (!first) out << ',';
      first = false;
      out << '[';
      write_string(out, flow.first);
      out << ',';
      write_string(out, flow.second);
      out << ']';
    }
    out << ']';
  };
  out << "{\"fitness\":";
  write_conformance_number(out, result.fitness);
  out << ",\"missing_activities\":";
  strings(result.missing_activities);
  out << ",\"additional_activities\":";
  strings(result.additional_activities);
  out << ",\"missing_flows\":";
  flows(result.missing_flows);
  out << ",\"additional_flows\":";
  flows(result.additional_flows);
  out << ",\"activity_measure_differences\":{";
  bool first = true;
  for (const auto& [activity, difference] : result.activity_measure_differences) {
    if (!first) out << ',';
    first = false;
    write_string(out, activity);
    out << ':' << difference;
  }
  out << "},\"non_conforming_activities_in_measure\":";
  strings(result.non_conforming_activities_in_measure);
  out << ",\"flow_measure_differences\":[";
  first = true;
  for (const auto& [flow, difference] : result.flow_measure_differences) {
    if (!first) out << ',';
    first = false;
    out << "{\"source_activity\":";
    write_string(out, flow.first);
    out << ",\"target_activity\":";
    write_string(out, flow.second);
    out << ",\"difference\":" << difference << '}';
  }
  out << "],\"non_conforming_flows_in_measure\":";
  flows(result.non_conforming_flows_in_measure);
  out << '}';
  return out.str();
}

}  // namespace minera
