// Round NV: a big log's cases for display as numbers (GET /api/traces?shape=compact&columns=<most>).
//
// The page and its helper threads keep a big log's cases as numbers: a place for each step, a number for each value of a
// column, an instant for each time. They made them out of 250 MB of JSON for 3.1 million events, each thread anew, and
// that was most of the 10 s from a log's overview to its cases. Here the numbers are made once, on several threads, from
// the log itself, and are sent as they are kept (the layout is in analysis_json_traces.hpp).
#include "minera/analysis_json_traces.hpp"

#include <algorithm>
#include <atomic>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "case_columns.hpp"
#include "json_utf8.hpp"
#include "minera/directly_follows_graph.hpp"
#include "parallel_parts.hpp"
#include "python_isoformat.hpp"

namespace minera {
namespace {

// Texts put together for one read of the page (LongTexts in lean-cases.ts).
constexpr std::size_t kTextsTogether = 4096;
// Cases for each thread; events a thread goes through again.
constexpr std::size_t kCasesPerThread = 1000;
// Different values from which on a column seems to have too many of them to be numbered.
constexpr std::size_t kFewValues = 2048;
// Text of case attributes read by the page at once.
constexpr std::size_t kAttributeText = std::size_t{1} << 20;

// `size` numbers, all of them zero, which take no memory before they are written.
template <typename T>
class Numbers {
 public:
  Numbers() = default;
  explicit Numbers(std::size_t size) : size_(size) {
    if (size && !(data_ = static_cast<T*>(std::calloc(size, sizeof(T))))) throw std::bad_alloc();
  }
  Numbers(Numbers&& other) noexcept : data_(std::exchange(other.data_, nullptr)), size_(std::exchange(other.size_, 0)) {}
  Numbers& operator=(Numbers&& other) noexcept {
    std::swap(data_, other.data_);
    std::swap(size_, other.size_);
    return *this;
  }
  ~Numbers() { std::free(data_); }
  T& operator[](std::size_t at) noexcept { return data_[at]; }
  const T& operator[](std::size_t at) const noexcept { return data_[at]; }
  [[nodiscard]] std::size_t size() const noexcept { return size_; }
  // The numbers as bytes that own them.
  CaseColumns::Section section() && {
    const std::size_t bytes = size_ * sizeof(T);
    size_ = 0;
    return {std::shared_ptr<const char>(reinterpret_cast<const char*>(std::exchange(data_, nullptr)),
                                        [](const char* data) { std::free(const_cast<char*>(data)); }),
            bytes};
  }

 private:
  T* data_ = nullptr;
  std::size_t size_ = 0;
};

CaseColumns::Section section_of(std::string text) {
  auto held = std::make_shared<const std::string>(std::move(text));
  return {std::shared_ptr<const char>(held, held->data()), held->size()};
}

// How the times of a column are written, as formOfTime in time-forms.ts tells it: digits of the second's part, what
// stands between day and hour, and what follows the time.
struct TimeForm {
  std::size_t length = 0;
  char between = ' ';
  std::size_t tail_at = 19;
  std::string tail;
  bool operator==(const TimeForm&) const = default;
};

constexpr double kNoTime = std::numeric_limits<double>::quiet_NaN();

int two_digits(std::string_view text, std::size_t at) {
  const int tens = text[at] - '0', ones = text[at + 1] - '0';
  return tens >= 0 && tens <= 9 && ones >= 0 && ones <= 9 ? tens * 10 + ones : -1;
}

// plainInstant of log-clock.ts: the milliseconds of "2022-01-03 12:35:00", "...T16:28:58.120Z" and "...+02:00", NaN for
// a text written in another way, which the page reads itself.
class PlainInstant {
 public:
  double operator()(std::string_view text) {
    const std::size_t size = text.size();
    if (size < 19 || text[4] != '-' || text[7] != '-' || text[13] != ':' || text[16] != ':') return kNoTime;
    if (text[10] != ' ' && text[10] != 'T') return kNoTime;
    const int century = two_digits(text, 0), years = two_digits(text, 2), month = two_digits(text, 5), day = two_digits(text, 8);
    const int hour = two_digits(text, 11), minute = two_digits(text, 14), second = two_digits(text, 17);
    if (century < 10 || years < 0 || month < 0 || day < 0 || hour < 0 || hour > 23 || minute < 0 || minute > 59 ||
        second < 0 || second > 59)
      return kNoTime;
    const int key = ((century * 100 + years) * 100 + month) * 100 + day;
    if (key != day_) {
      day_ = key;
      midnight_ = midnight(century * 100 + years, month, day);
    }
    std::size_t at = 19;
    int part = 0;
    if (at < size && text[at] == '.') {
      int worth = 100;
      for (++at; at < size && text[at] >= '0' && text[at] <= '9'; ++at) {
        part += (text[at] - '0') * worth;
        worth = worth == 100 ? 10 : worth == 10 ? 1 : 0;
      }
      if (at == 20) return kNoTime;
    }
    const double time = midnight_ + ((hour * 60 + minute) * 60 + second) * 1000.0 + part;
    if (at == size) return time;
    if (text[at] == 'Z') return at + 1 == size ? time : kNoTime;
    if ((text[at] != '+' && text[at] != '-') || at + 6 != size || text[at + 3] != ':') return kNoTime;
    const int hours = two_digits(text, at + 1), minutes = two_digits(text, at + 4);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return kNoTime;
    return time - (text[at] == '+' ? 1 : -1) * (hours * 60 + minutes) * 60'000.0;
  }

 private:
  static double midnight(int year, int month, int day) {
    static constexpr int kDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (month < 1 || month > 12 || day < 1) return kNoTime;
    const bool leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    if (day > kDays[month - 1] + (month == 2 && leap ? 1 : 0)) return kNoTime;
    return static_cast<double>(detail::python_iso::days_from_civil(year, month, day)) * 86'400'000.0;
  }
  int day_ = -1;
  double midnight_ = kNoTime;
};

// formOfTime: how a time is written; none where its text cannot be made from its number again.
std::optional<TimeForm> form_of(std::string_view text, PlainInstant& instant) {
  if (std::isnan(instant(text))) return std::nullopt;
  std::size_t tail_at = 19;
  if (tail_at < text.size() && text[tail_at] == '.')
    do ++tail_at;
    while (tail_at < text.size() && text[tail_at] >= '0' && text[tail_at] <= '9');
  if (tail_at > 23) return std::nullopt;
  return TimeForm{text.size(), text[10], tail_at, std::string(text.substr(tail_at))};
}

// isOfForm: the time where the text is written in this form, else NaN.
double of_form(std::string_view text, const TimeForm& form, PlainInstant& instant) {
  if (text.size() != form.length || text[10] != form.between) return kNoTime;
  if (form.tail_at > 19 && !(text[19] == '.' && text[form.tail_at - 1] >= '0' && text[form.tail_at - 1] <= '9')) return kNoTime;
  if (text.substr(form.tail_at) != form.tail) return kNoTime;
  return instant(text);
}

// The characters of a UTF-8 text as the page counts them (UTF-16), and whether it is all ASCII.
std::size_t page_length(std::string_view text, bool& ascii) {
  std::size_t length = 0;
  unsigned char all = 0;
  for (const char c : text) all |= static_cast<unsigned char>(c);
  ascii = all < 0x80;
  if (ascii) return text.size();
  for (const char c : text) {
    const auto byte = static_cast<unsigned char>(c);
    length += (byte & 0xC0) != 0x80;
    length += byte >= 0xF0;
  }
  return length;
}

// Texts of one part of the log, one after the other.
class PartTexts {
 public:
  void add(std::string_view text) {
    bytes_ += text;
    bool ascii = true;
    const auto length = page_length(text, ascii);
    if (!ascii && !detail::is_clean_utf8(text)) clean = false;
    sizes_.push_back({static_cast<std::uint32_t>(text.size()), static_cast<std::uint32_t>(length)});
  }
  [[nodiscard]] std::size_t count() const noexcept { return sizes_.size(); }
  [[nodiscard]] std::vector<std::string_view> views() const {
    std::vector<std::string_view> out;
    out.reserve(sizes_.size());
    std::size_t at = 0;
    for (const auto& size : sizes_) { out.push_back(std::string_view(bytes_).substr(at, size.bytes)); at += size.bytes; }
    return out;
  }
  bool clean = true;

 private:
  friend class AllTexts;
  struct Size { std::uint32_t bytes, length; };
  std::string bytes_;
  std::vector<Size> sizes_;
};

// The header is one JSON object; sections are named by their place in the list.
class Writer {
 public:
  std::string head;

  std::size_t numbers(CaseColumns::Section section) { return keep(numbers_, std::move(section)); }
  std::size_t texts(CaseColumns::Section section) { return keep(texts_, std::move(section)); }
  template <typename T>
  void put(std::string_view key, T value) {
    head += '"';
    head += key;
    head += "\":";
    if constexpr (std::is_same_v<T, bool>) head += value ? "true" : "false";
    else head += std::to_string(value);
    head += ',';
  }
  void put_text(std::string_view key, std::string_view value) {
    head += '"';
    head += key;
    head += "\":";
    detail::append_json_text(head, value);
    head += ',';
  }
  void close(char bracket) {
    if (head.back() == ',') head.pop_back();
    head += bracket;
  }

  // The 16 bytes that say how long the parts are, the header, the numbers, the texts.
  CaseColumns finish() && {
    while (head.size() % 8) head += ' ';
    if (numbers_.size > kMost || texts_.size > kMost || head.size() > kMost) return {};
    const std::uint32_t sizes[] = {static_cast<std::uint32_t>(head.size()), static_cast<std::uint32_t>(numbers_.size),
                                   static_cast<std::uint32_t>(texts_.size)};
    std::string opening = "MNRC";
    opening.append(reinterpret_cast<const char*>(sizes), sizeof sizes);
    opening += head;
    CaseColumns out;
    out.add(section_of(std::move(opening)));
    for (auto* list : {&numbers_, &texts_})
      for (auto& section : list->sections) out.add(std::move(section));
    return out;
  }

 private:
  // A browser's array takes 2 GB.
  static constexpr std::size_t kMost = 0x7FFFFFFF;
  struct List {
    std::vector<CaseColumns::Section> sections;
    std::size_t size = 0;
  };
  // Where the section begins, each at a multiple of 8.
  static std::size_t keep(List& list, CaseColumns::Section section) {
    const auto at = list.size, bytes = section.size;
    list.sections.push_back(std::move(section));
    list.size += bytes;
    if (const auto over = bytes % 8) {
      list.sections.push_back(section_of(std::string(8 - over, '\0')));
      list.size += 8 - over;
    }
    return at;
  }
  List numbers_, texts_;
};

// The texts of all parts as the page keeps them: where each begins among the 4,096 it is read with, and where those do.
class AllTexts {
 public:
  explicit AllTexts(std::vector<PartTexts> parts) : parts_(std::move(parts)) {
    firsts_.push_back(0);
    for (const auto& part : parts_) firsts_.push_back(firsts_.back() + part.count());
  }
  // The number of a part's first text, counted from 0.
  [[nodiscard]] std::size_t first(std::size_t part) const { return firsts_[part]; }

  void write(Writer& writer) && {
    Numbers<std::uint32_t> starts(firsts_.back());
    std::string pieces;
    std::size_t base = 0, length = 0;
    for (std::size_t p = 0; p < parts_.size(); ++p) {
      auto& part = parts_[p];
      std::size_t at = base;
      for (std::size_t t = 0; t < part.sizes_.size(); ++t) {
        const auto number = firsts_[p] + t;
        if (number % kTextsTogether == 0) {
          length = 0;
          pieces += std::to_string(at);
          pieces += ',';
        }
        starts[number] = static_cast<std::uint32_t>(length);
        length += part.sizes_[t].length;
        at += part.sizes_[t].bytes;
      }
      base = at;
    }
    pieces += std::to_string(base);
    std::string all;
    // One section, as the page reads the texts across the parts of the log.
    if (parts_.size() == 1) all = std::move(parts_[0].bytes_);
    else {
      all.reserve(base);
      for (auto& part : parts_) { all += part.bytes_; std::string().swap(part.bytes_); }
    }
    writer.put("count", firsts_.back());
    writer.put("starts", writer.numbers(std::move(starts).section()));
    writer.put("at", writer.texts(section_of(std::move(all))));
    writer.head += "\"pieces\":[" + pieces + "],";
  }

 private:
  std::vector<PartTexts> parts_;
  std::vector<std::size_t> firsts_;
};

// Texts by the order they come up in, each once: views of texts the log holds. A table of places without a node for
// each text, as a big log has tens of thousands of different ones.
class Dictionary {
 public:
  std::vector<std::string_view> texts;
  // Its number, counted from 1.
  std::uint32_t number(std::string_view text) {
    if (2 * (texts.size() + 1) > slots_.size()) grow();
    const auto hash = hash_of(text);
    for (auto at = hash & (slots_.size() - 1);; at = (at + 1) & (slots_.size() - 1)) {
      auto& slot = slots_[at];
      if (!slot.number) {
        texts.push_back(text);
        slot = {static_cast<std::uint32_t>(hash >> 32), static_cast<std::uint32_t>(texts.size())};
        return slot.number;
      }
      if (slot.hash == static_cast<std::uint32_t>(hash >> 32) && texts[slot.number - 1] == text) return slot.number;
    }
  }

 private:
  struct Slot { std::uint32_t hash = 0, number = 0; };
  static std::uint64_t hash_of(std::string_view text) {
    std::uint64_t hash = 0x9E3779B97F4A7C15ULL ^ text.size();
    const auto mix = [&](std::uint64_t word) {
      hash = (hash ^ word) * 0xFF51AFD7ED558CCDULL;
      hash ^= hash >> 32;
    };
    std::size_t at = 0;
    std::uint64_t word = 0;
    for (; at + 8 <= text.size(); at += 8) { std::memcpy(&word, text.data() + at, 8); mix(word); }
    word = 0;
    if (at < text.size()) std::memcpy(&word, text.data() + at, text.size() - at);
    mix(word);
    return hash * 0xC4CEB9FE1A85EC53ULL;
  }
  void grow() {
    slots_.assign(std::max<std::size_t>(16, 2 * slots_.size()), {});
    for (std::size_t t = 0; t < texts.size(); ++t) {
      const auto hash = hash_of(texts[t]);
      auto at = hash & (slots_.size() - 1);
      while (slots_[at].number) at = (at + 1) & (slots_.size() - 1);
      slots_[at] = {static_cast<std::uint32_t>(hash >> 32), static_cast<std::uint32_t>(t + 1)};
    }
  }
  std::vector<Slot> slots_;
};

struct Layout {
  std::vector<std::string_view> keys;
  std::vector<std::size_t> columns;
};

// What one part of the log says of one column.
struct ColumnPart {
  Dictionary dictionary;
  std::optional<TimeForm> form;
  // Whether it has a value; all of them are times written alike; an empty text is among them.
  bool any = false, times = true, empties = false;
  // Beside the numbers of its values, from where it seems to have too many of them: each time, or each text.
  enum class Gathers { kNothing, kTimes, kTexts } gathers = Gathers::kNothing;
  PartTexts texts;
};

struct Column {
  std::string_view key;
  Numbers<std::uint16_t> codes;
  Numbers<std::uint8_t> empties;
  // Of a column with more values than are numbered: the place of each event's text among those of its part, or its time.
  Numbers<std::uint32_t> places;
  Numbers<double> times;
  std::once_flag empties_made, places_made, times_made;
  std::vector<ColumnPart> parts;
  // More different values than are numbered.
  std::atomic<bool> many{false};
};

struct Part {
  std::size_t begin = 0, end = 0;
  std::vector<Layout> layouts;
  std::vector<std::int32_t> layout_numbers;
  Dictionary who, lifecycles;
  bool any_who = false, any_lifecycle = false;
  std::optional<TimeForm> form;
  bool alike = true;
  std::vector<std::string> attributes;
  std::vector<std::size_t> attribute_cases;
  bool any_attributes = false;
  bool fits = true;
};

class CaseColumnsWriter {
 public:
  CaseColumnsWriter(const EventLog& log, const DirectlyFollowsGraph& graph, std::string_view head, std::size_t most)
      : log_(log), graph_(graph), most_(std::clamp<std::size_t>(most, 1, 65'535)) {
    writer_.head = head;
  }

  CaseColumns write() {
    const auto cases = log_.traces.size();
    starts_ = Numbers<std::int32_t>(cases + 1);
    std::size_t events = 0;
    for (std::size_t c = 0; c < cases; ++c) {
      starts_[c] = static_cast<std::int32_t>(events);
      events += log_.traces[c].events.size();
      if (events > 0x7FFFFFF0) return {};
    }
    starts_[cases] = static_cast<std::int32_t>(events);
    events_ = events;
    steps_ = Numbers<std::int32_t>(events);
    laid_ = Numbers<std::int32_t>(events);
    instants_ = Numbers<double>(events);
    who_ = Numbers<std::uint32_t>(events);
    lifecycles_ = Numbers<std::uint32_t>(events);
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      parts_[p].begin = begin;
      parts_[p].end = end;
      read(parts_[p], p);
    });
    for (const auto& part : parts_)
      if (!part.fits) return {};
    writer_.head += ",\"shape\":\"columns\",";
    writer_.put("starts", writer_.numbers(std::move(starts_copy()).section()));
    writer_.put("steps", writer_.numbers(std::move(steps_).section()));
    if (!write_ids()) return {};
    write_attributes();
    if (!write_stamps()) return {};
    write_named("who", who_, &Part::who, &Part::any_who);
    write_named("lifecycles", lifecycles_, &Part::lifecycles, &Part::any_lifecycle);
    if (!write_columns()) return {};
    writer_.close('}');
    if (!detail::is_clean_utf8(writer_.head) || !clean_) return {};
    return std::move(writer_).finish();
  }

 private:
  // The same parts each time: what one finds out about a part is asked for by its number.
  template <typename Do>
  void in_parts(const Do& todo) {
    const auto cases = log_.traces.size();
    if (bounds_.empty()) {
      std::mutex mutex;
      detail::in_parallel_parts(cases, kCasesPerThread, [&](std::size_t begin, std::size_t end) {
        const std::lock_guard<std::mutex> lock(mutex);
        if (begin < end) bounds_.emplace(begin, end);
      });
      if (bounds_.empty()) bounds_.emplace(0, 0);
      parts_ = std::vector<Part>(bounds_.size());
    }
    std::vector<std::pair<std::size_t, std::size_t>> bounds(bounds_.begin(), bounds_.end());
    detail::in_parallel_parts(bounds.size(), 1, [&](std::size_t from, std::size_t to) {
      for (auto p = from; p < to; ++p) todo(bounds[p].first, bounds[p].second, p);
    });
  }

  Numbers<std::int32_t> starts_copy() {
    Numbers<std::int32_t> copy(starts_.size());
    for (std::size_t c = 0; c < copy.size(); ++c) copy[c] = starts_[c];
    return copy;
  }

  std::size_t column_of(std::string_view key) {
    const std::lock_guard<std::mutex> lock(mutex_);
    const auto [at, added] = places_.try_emplace(key, columns_.size());
    if (added) {
      auto column = std::make_unique<Column>();
      column->key = key;
      column->codes = Numbers<std::uint16_t>(events_);
      column->parts = std::vector<ColumnPart>(parts_.size());
      columns_.push_back(std::move(column));
    }
    return at->second;
  }

  // The place of an event's columns among the part's, `last` where they are those of the event before; none where one
  // is named twice, which only the text says as it is.
  static bool is(const Layout& layout, AttributeView attributes) {
    if (layout.keys.size() != attributes.size()) return false;
    for (std::size_t k = 0; k < attributes.size(); ++k)
      if (layout.keys[k] != std::string_view(attributes[k].key)) return false;
    return true;
  }
  std::optional<std::size_t> layout_of(Part& part, std::unordered_map<std::string, std::size_t>& places, AttributeView attributes, std::size_t last) {
    if (last < part.layouts.size() && is(part.layouts[last], attributes)) return last;
    Layout layout;
    std::string joined;
    for (const auto& attribute : attributes) {
      const std::string_view key(attribute.key);
      if (std::find(layout.keys.begin(), layout.keys.end(), key) != layout.keys.end()) return std::nullopt;
      layout.keys.push_back(key);
      joined += std::to_string(key.size());
      joined += ':';
      joined += key;
    }
    const auto [at, added] = places.try_emplace(std::move(joined), part.layouts.size());
    if (added) {
      for (const auto& key : layout.keys) layout.columns.push_back(column_of(key));
      part.layouts.push_back(std::move(layout));
    }
    return at->second;
  }

  static bool same(const EventAttribute& one, const EventAttribute& other) {
    return &one == &other || (one.is_null == other.is_null &&
                              (one.is_null || event_attribute_lexical_value(one) == event_attribute_lexical_value(other)));
  }

  void read(Part& part, std::size_t p) {
    std::unordered_map<std::string_view, std::int32_t> ids;
    std::unordered_map<std::string, std::size_t> places;
    std::vector<Column*> columns;  // of `layout`
    PlainInstant instant;
    std::size_t layout = 0;
    bool laid = false;
    std::string_view who, lifecycle, activity;
    std::uint32_t who_number = 0, lifecycle_number = 0;
    std::int32_t step = -1;
    for (std::size_t c = part.begin; c < part.end; ++c) {
      const auto& trace = log_.traces[c];
      add_attributes(part, trace.attributes);
      const Event* before = nullptr;
      std::size_t at = static_cast<std::size_t>(starts_[c]);
      for (const auto& event : trace.events) {
        if (step < 0 || event.activity != activity) {
          auto known = ids.find(event.activity);
          if (known == ids.end()) known = ids.emplace(event.activity, static_cast<std::int32_t>(*graph_.activity_id(event.activity))).first;
          activity = event.activity;
          step = known->second;
        }
        steps_[at] = step;
        read_time(part, event.timestamp, at, instant);
        if (event.has_resource()) {
          if (!who_number || event.resource != who) { who = event.resource; who_number = part.who.number(who); }
          who_[at] = who_number;
          part.any_who = true;
        }
        if (event.has_lifecycle()) {
          if (!lifecycle_number || event.lifecycle != lifecycle) { lifecycle = event.lifecycle; lifecycle_number = part.lifecycles.number(lifecycle); }
          lifecycles_[at] = lifecycle_number;
          part.any_lifecycle = true;
        }
        const AttributeView attributes = event.attributes;
        if (!attributes.empty()) {
          const auto own = layout_of(part, places, attributes, layout);
          if (!own) { part.fits = false; return; }
          const bool compare = before && laid && *own == layout && !before->attributes.empty();
          if (!laid || *own != layout) {
            layout = *own;
            laid = true;
            columns.clear();
            const std::lock_guard<std::mutex> lock(mutex_);
            for (const auto place : part.layouts[layout].columns) columns.push_back(columns_[place].get());
          }
          const AttributeView earlier = compare ? AttributeView(before->attributes) : attributes;
          bool alike = compare;
          for (std::size_t k = 0; k < attributes.size(); ++k) {
            const auto& attribute = attributes[k];
            validate_native_na_attribute(attribute, "log export JSON");
            auto& column = *columns[k];
            if (compare && same(attribute, earlier[k])) {
              column.codes[at] = column.codes[at - 1];
              const auto& own = column.parts[p];
              if (own.empties) column.empties[at] = column.empties[at - 1];
              if (own.gathers == ColumnPart::Gathers::kTimes) column.times[at] = column.times[at - 1];
              else if (own.gathers == ColumnPart::Gathers::kTexts) column.places[at] = column.places[at - 1];
              continue;
            }
            alike = false;
            if (!attribute.is_null) read_value(column, column.parts[p], event_attribute_lexical_value(attribute), at, starts_[part.begin], starts_[part.end], instant);
          }
          laid_[at] = alike ? -1 : static_cast<std::int32_t>(layout) + 1;
        }
        before = &event;
        ++at;
      }
    }
  }

  void read_time(Part& part, std::string_view text, std::size_t at, PlainInstant& instant) {
    if (part.alike && !part.form && !(part.form = form_of(text, instant))) part.alike = false;
    if (part.alike) {
      const double time = of_form(text, *part.form, instant);
      if (!std::isnan(time)) { instants_[at] = time; return; }
      part.alike = false;
    }
    instants_[at] = instant(text);
  }

  void read_value(Column& column, ColumnPart& part, std::string_view text, std::size_t at, std::int32_t begin, std::int32_t end, PlainInstant& instant) {
    using Gathers = ColumnPart::Gathers;
    if (text.empty()) {
      std::call_once(column.empties_made, [&] { column.empties = Numbers<std::uint8_t>(events_); });
      column.empties[at] = 1;
      part.empties = true;
      part.times = false;
    } else {
      if (!column.many.load(std::memory_order_relaxed)) {
        const auto known = part.dictionary.texts.size();
        const auto number = part.dictionary.number(text);
        if (number <= most_) column.codes[at] = static_cast<std::uint16_t>(number);
        else column.many.store(true, std::memory_order_relaxed);
        if (part.gathers == Gathers::kNothing && part.dictionary.texts.size() == known) return;
      }
      double time = kNoTime;
      if (part.times) {
        if (!part.any) part.form = form_of(text, instant);
        if (part.form) time = of_form(text, *part.form, instant);
        part.times = !std::isnan(time);
      }
      part.any = true;
      if (part.gathers == Gathers::kNothing && (column.many.load(std::memory_order_relaxed) || part.dictionary.texts.size() > std::min(most_, kFewValues)))
        gather(column, part, static_cast<std::size_t>(begin), at, static_cast<std::size_t>(end), instant);
      if (part.gathers == Gathers::kTimes) column.times[at] = time;
    }
    if (part.gathers == Gathers::kTexts) {
      part.texts.add(text);
      column.places[at] = static_cast<std::uint32_t>(part.texts.count());
    }
  }

  // From event `at` on each value of the column is kept for itself: those before it, from `begin` on, by their numbers.
  // `end`: of the part, whose events have no time until they are read.
  void gather(Column& column, ColumnPart& part, std::size_t begin, std::size_t at, std::size_t end, PlainInstant& instant) {
    const auto& known = part.dictionary.texts;
    if (part.times) {
      part.gathers = ColumnPart::Gathers::kTimes;
      std::call_once(column.times_made, [&] { column.times = Numbers<double>(events_); });
      std::vector<double> times{kNoTime};
      for (const auto text : known) times.push_back(instant(text));
      for (auto event = begin; event < at; ++event) column.times[event] = times[column.codes[event]];
      std::fill(&column.times[0] + at, &column.times[0] + end, kNoTime);
      return;
    }
    part.gathers = ColumnPart::Gathers::kTexts;
    std::call_once(column.places_made, [&] { column.places = Numbers<std::uint32_t>(events_); });
    for (const auto text : known) part.texts.add(text);
    std::uint32_t empty = 0;
    if (part.empties) { part.texts.add(""); empty = static_cast<std::uint32_t>(part.texts.count()); }
    for (auto event = begin; event < at; ++event)
      column.places[event] = column.codes[event] ? column.codes[event] : empty && column.empties[event] ? empty : 0;
  }

  void add_attributes(Part& part, AttributeView attributes) {
    if (part.attributes.empty() || part.attributes.back().size() > kAttributeText) {
      part.attributes.emplace_back();
      part.attribute_cases.push_back(0);
    }
    auto& text = part.attributes.back();
    text += part.attribute_cases.back()++ ? ',' : '[';
    if (attributes.empty()) { text += '0'; return; }
    part.any_attributes = true;
    detail::append_case_attributes(text, attributes);
  }

  bool write_ids() {
    std::vector<PartTexts> texts(parts_.size());
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      for (auto c = begin; c < end; ++c) texts[p].add(log_.traces[c].case_id);
    });
    return write_texts("ids", std::move(texts));
  }

  bool write_texts(std::string_view key, std::vector<PartTexts> texts) {
    for (const auto& part : texts)
      if (!part.clean) return false;
    writer_.head += '"';
    writer_.head += key;
    writer_.head += "\":{";
    AllTexts(std::move(texts)).write(writer_);
    writer_.close('}');
    writer_.head += ',';
    return true;
  }

  // Texts there are few of, as a list the page reads at once.
  void write_list(std::string_view key, const std::vector<std::string_view>& texts) {
    std::string list = "[";
    for (const auto text : texts) {
      if (list.size() > 1) list += ',';
      detail::append_json_text(list, text);
    }
    list += ']';
    clean_ = clean_ && detail::is_clean_utf8(list);
    write_piece(key, std::move(list));
  }
  void write_piece(std::string_view key, std::string text) {
    const auto size = text.size(), at = writer_.texts(section_of(std::move(text)));
    writer_.head += '"';
    writer_.head += key;
    writer_.head += "\":[" + std::to_string(at) + "," + std::to_string(size) + "],";
  }

  void write_attributes() {
    if (std::none_of(parts_.begin(), parts_.end(), [](const Part& part) { return part.any_attributes; })) return;
    writer_.head += "\"attributes\":[";
    for (auto& part : parts_)
      for (auto& text : part.attributes) {
        text += ']';
        clean_ = clean_ && detail::is_clean_utf8(text);
        const auto size = text.size(), at = writer_.texts(section_of(std::move(text)));
        writer_.head += "[" + std::to_string(at) + "," + std::to_string(size) + "],";
      }
    writer_.close(']');
    writer_.head += ',';
  }

  bool write_stamps() {
    const TimeForm* form = nullptr;
    bool alike = events_ > 0;
    for (const auto& part : parts_) {
      if (part.begin == part.end || starts_[part.begin] == starts_[part.end]) continue;
      if (!part.alike || (form && !(*form == *part.form))) alike = false;
      else form = &*part.form;
    }
    if (alike) writer_.put_text("form", first_event().timestamp);
    writer_.put("instants", writer_.numbers(std::move(instants_).section()));
    if (alike || !events_) return true;
    std::vector<PartTexts> texts(parts_.size());
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      for (auto c = begin; c < end; ++c)
        for (const auto& event : log_.traces[c].events) texts[p].add(event.timestamp);
    });
    return write_texts("stamps", std::move(texts));
  }
  const Event& first_event() const {
    return *std::find_if(log_.traces.begin(), log_.traces.end(), [](const Trace& trace) { return !trace.events.empty(); })->events.begin();
  }

  // The numbers of a part's own list become those of the whole log's.
  template <typename T>
  void renumber(Numbers<T>& numbers, const std::vector<std::vector<T>>& own) {
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      const auto& to = own[p];
      bool alike = true;
      for (std::size_t n = 0; n < to.size() && alike; ++n) alike = to[n] == n;
      if (alike) return;
      for (auto at = starts_[begin]; at < starts_[end]; ++at) numbers[at] = to[numbers[at]];
    });
  }

  void write_named(std::string_view key, Numbers<std::uint32_t>& numbers, Dictionary Part::*names, bool Part::*any) {
    if (std::none_of(parts_.begin(), parts_.end(), [&](const Part& part) { return part.*any; })) return;
    Dictionary all;
    std::vector<std::vector<std::uint32_t>> own(parts_.size());
    for (std::size_t p = 0; p < parts_.size(); ++p) {
      own[p].push_back(0);
      for (const auto text : (parts_[p].*names).texts) own[p].push_back(all.number(text));
    }
    renumber(numbers, own);
    writer_.head += '"';
    writer_.head += key;
    writer_.head += "\":{";
    writer_.put("numbers", writer_.numbers(std::move(numbers).section()));
    write_list("texts", all.texts);
    writer_.close('}');
    writer_.head += ',';
  }

  bool write_columns() {
    // The layouts of all parts in the order they come up in the log, and with them the columns.
    std::vector<const Layout*> layouts;
    std::vector<std::vector<std::int32_t>> own(parts_.size());
    std::vector<std::size_t> order;
    std::vector<char> ordered(columns_.size());
    std::map<std::vector<std::size_t>, std::int32_t> numbers;
    for (std::size_t p = 0; p < parts_.size(); ++p) {
      for (const auto& layout : parts_[p].layouts) {
        const auto [at, added] = numbers.try_emplace(layout.columns, static_cast<std::int32_t>(layouts.size()) + 1);
        own[p].push_back(at->second);
        if (!added) continue;
        layouts.push_back(&layout);
        for (const auto column : layout.columns)
          if (!std::exchange(ordered[column], 1)) order.push_back(column);
      }
    }
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      const auto& to = own[p];
      for (auto at = starts_[begin]; at < starts_[end]; ++at)
        if (laid_[at] > 0) laid_[at] = to[static_cast<std::size_t>(laid_[at]) - 1];
    });
    std::vector<std::size_t> place(columns_.size());
    for (std::size_t o = 0; o < order.size(); ++o) place[order[o]] = o;
    writer_.head += "\"layouts\":[";
    for (const auto* layout : layouts) {
      writer_.head += '[';
      for (const auto column : layout->columns) writer_.head += std::to_string(place[column]) + ",";
      writer_.close(']');
      writer_.head += ',';
    }
    writer_.close(']');
    writer_.head += ",\"columns\":[";
    for (const auto column : order) {
      writer_.head += '{';
      if (!write_column(*columns_[column], column, layouts)) return false;
      writer_.close('}');
      writer_.head += ',';
      columns_[column].reset();
    }
    writer_.close(']');
    writer_.head += ',';
    writer_.put("laid", writer_.numbers(std::move(laid_).section()));
    return true;
  }

  bool write_column(Column& column, std::size_t place, const std::vector<const Layout*>& layouts) {
    writer_.put_text("key", column.key);
    if (!column.many) {
      Dictionary all;
      std::vector<std::vector<std::uint16_t>> own(parts_.size());
      for (std::size_t p = 0; p < parts_.size() && all.texts.size() <= most_; ++p) {
        own[p].push_back(0);
        for (const auto text : column.parts[p].dictionary.texts) own[p].push_back(static_cast<std::uint16_t>(all.number(text)));
      }
      if (all.texts.size() <= most_) {
        renumber(column.codes, own);
        writer_.put("codes", writer_.numbers(std::move(column.codes).section()));
        write_list("texts", all.texts);
        if (column.empties.size()) writer_.put("empties", writer_.numbers(std::move(column.empties).section()));
        return true;
      }
    }
    // Too many values: a time for each event, or a text for each that has another than the event before.
    using Gathers = ColumnPart::Gathers;
    const TimeForm* form = nullptr;
    bool times = true;
    for (const auto& part : column.parts) {
      if (!part.any && !part.empties) continue;
      times = times && part.times && (!form || *form == *part.form);
      if (part.form) form = &*part.form;
    }
    const auto wanted = times ? Gathers::kTimes : Gathers::kTexts;
    if (times) std::call_once(column.times_made, [&] { column.times = Numbers<double>(events_); });
    else std::call_once(column.places_made, [&] { column.places = Numbers<std::uint32_t>(events_); });
    std::vector<std::string_view> firsts(parts_.size());
    std::atomic<bool> by_case{true};
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      PlainInstant instant;
      auto& part = column.parts[p];
      const auto first = static_cast<std::size_t>(starts_[begin]), last = static_cast<std::size_t>(starts_[end]);
      if (!part.any && !part.empties) { if (times) std::fill(&column.times[0] + first, &column.times[0] + last, kNoTime); return; }
      if (part.gathers == Gathers::kNothing) { part.times = times; gather(column, part, first, last, last, instant); }
      // Times in several forms, or a text among them: the texts are read again.
      else if (part.gathers != wanted) read_texts(column, part, layouts, place, begin, end);
      if (times && !part.dictionary.texts.empty()) firsts[p] = part.dictionary.texts[0];
      if (times) one_a_case(begin, end, by_case, [&](std::size_t one, std::size_t other) { return column.times[one] == column.times[other]; }, [&](std::size_t at) { return !std::isnan(column.times[at]); });
      else {
        const auto views = part.texts.views();
        const auto text = [&](std::size_t at) { return views[column.places[at] - 1]; };
        one_a_case(begin, end, by_case, [&](std::size_t one, std::size_t other) { return column.places[one] == column.places[other] || text(one) == text(other); }, [&](std::size_t at) { return column.places[at] && !text(at).empty(); });
      }
    });
    writer_.put("byCase", by_case.load());
    if (times) {
      const auto sample = std::find_if(firsts.begin(), firsts.end(), [](std::string_view text) { return !text.empty(); });
      if (sample == firsts.end()) return false;
      writer_.put_text("form", *sample);
      writer_.put("times", writer_.numbers(std::move(column.times).section()));
      return true;
    }
    // Places among a part's own texts go on from those of the parts before it.
    std::vector<PartTexts> texts;
    std::vector<std::uint32_t> before(parts_.size());
    for (std::size_t p = 0; p < parts_.size(); ++p) {
      if (p) before[p] = before[p - 1] + static_cast<std::uint32_t>(texts[p - 1].count());
      texts.push_back(std::move(column.parts[p].texts));
    }
    in_parts([&](std::size_t begin, std::size_t end, std::size_t p) {
      if (before[p]) for (auto at = starts_[begin]; at < starts_[end]; ++at) if (column.places[at]) column.places[at] += before[p];
    });
    writer_.put("numbers", writer_.numbers(std::move(column.places).section()));
    return write_texts("texts", std::move(texts));
  }

  // Whether every case of the part has one value on all of its events, or none on any.
  template <typename Same, typename Has>
  void one_a_case(std::size_t begin, std::size_t end, std::atomic<bool>& by_case, const Same& same, const Has& has) {
    for (auto c = begin; c < end && by_case.load(std::memory_order_relaxed); ++c) {
      const auto first = static_cast<std::size_t>(starts_[c]), last = static_cast<std::size_t>(starts_[c + 1]);
      if (first == last) continue;
      const bool any = has(first);
      for (auto at = first + 1; at < last; ++at)
        if (has(at) != any || (any && !same(first, at))) { by_case.store(false, std::memory_order_relaxed); break; }
    }
  }

  // A part's texts of one column from its events, the place of each beside them.
  void read_texts(Column& column, ColumnPart& part, const std::vector<const Layout*>& layouts, std::size_t place, std::size_t begin, std::size_t end) {
    part.texts = {};
    std::vector<std::size_t> stands;  // where the column stands among those of each layout
    for (const auto* layout : layouts)
      stands.push_back(static_cast<std::size_t>(std::find(layout->columns.begin(), layout->columns.end(), place) - layout->columns.begin()));
    for (auto c = begin; c < end; ++c) {
      auto at = static_cast<std::size_t>(starts_[c]);
      std::size_t layout = 0;
      for (const auto& event : log_.traces[c].events) {
        const auto laid = laid_[at];
        if (laid < 0) column.places[at] = column.places[at - 1];
        else {
          layout = static_cast<std::size_t>(laid);
          column.places[at] = 0;
          if (layout && stands[layout - 1] < layouts[layout - 1]->columns.size()) {
            const AttributeView attributes = event.attributes;
            const auto& attribute = attributes[stands[layout - 1]];
            if (!attribute.is_null) {
              part.texts.add(event_attribute_lexical_value(attribute));
              column.places[at] = static_cast<std::uint32_t>(part.texts.count());
            }
          }
        }
        ++at;
      }
    }
  }

  const EventLog& log_;
  const DirectlyFollowsGraph& graph_;
  const std::size_t most_;
  std::size_t events_ = 0;
  Writer writer_;
  bool clean_ = true;
  std::map<std::size_t, std::size_t> bounds_;
  std::vector<Part> parts_;
  Numbers<std::int32_t> starts_, steps_, laid_;
  Numbers<double> instants_;
  Numbers<std::uint32_t> who_, lifecycles_;
  std::mutex mutex_;
  std::unordered_map<std::string_view, std::size_t> places_;
  std::vector<std::unique_ptr<Column>> columns_;
};

}  // namespace

CaseColumns analysis_traces_columns(const EventLog& log, const DirectlyFollowsGraph& graph, std::string_view head, std::size_t most) {
  // A page reads the numbers as its machine does, which is little-endian wherever there is a browser.
  if constexpr (std::endian::native != std::endian::little) return {};
  return CaseColumnsWriter(log, graph, head, most).write();
}

}  // namespace minera
