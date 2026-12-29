#include "minera/ocel_value_history.hpp"

#include "case_columns.hpp"
#include "minera/timestamp.hpp"
#include "ocel_changing_values.hpp"
#include "ocel_ids.hpp"
#include "ocel_value_spans.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace minera {
namespace {

using namespace ocel_spans;

// The axis: periods of a round length, at most `most` of them, from `from` to `to`.
struct Periods {
  std::int64_t from, to, step, grid;
  std::size_t count;

  Periods(std::int64_t begin, std::int64_t end, std::size_t most) : from(begin), to(std::max(end, begin + kSecond)) {
    static constexpr std::array<std::int64_t, 21> kSteps = {
        kSecond, 10 * kSecond, 60 * kSecond, 300 * kSecond, 900 * kSecond, 1800 * kSecond, 3600 * kSecond, 2 * 3600 * kSecond,
        4 * 3600 * kSecond, 6 * 3600 * kSecond, 12 * 3600 * kSecond, kDay, 2 * kDay, 7 * kDay, 14 * kDay, 28 * kDay,
        91 * kDay, 182 * kDay, 364 * kDay, 3640 * kDay, 36400 * kDay};
    for (const auto length : kSteps) {
      step = length;
      // Weeks start on a Monday: the epoch is a Thursday.
      const auto offset = step >= 7 * kDay ? 4 * kDay : 0;
      grid = from - floor_mod(from - offset, step);
      count = static_cast<std::size_t>((to - 1 - grid) / step) + 1;
      if (count <= most) break;
    }
  }
  static std::int64_t floor_mod(std::int64_t value, std::int64_t by) { return ((value % by) + by) % by; }
  std::size_t of(std::int64_t time) const {
    return std::min(count - 1, static_cast<std::size_t>((std::clamp(time, from, to) - grid) / step));
  }
  std::int64_t start(std::size_t period) const { return std::max(from, grid + static_cast<std::int64_t>(period) * step); }
  std::int64_t end(std::size_t period) const { return std::min(to, grid + static_cast<std::int64_t>(period + 1) * step); }
};

// What is there on average in each period: spans of time with a weight, added up.
class Average {
 public:
  explicit Average(const Periods& periods) : periods_(&periods), part_(periods.count), whole_(periods.count + 1) {}
  void add(std::int64_t from, std::int64_t to, double weight = 1) {
    from = std::max(from, periods_->from);
    to = std::min(to, periods_->to);
    if (from >= to) return;
    const auto first = periods_->of(from), last = periods_->of(to);
    if (first == last) {
      part_[first] += weight * static_cast<double>(to - from);
      return;
    }
    part_[first] += weight * static_cast<double>(periods_->end(first) - from);
    part_[last] += weight * static_cast<double>(to - periods_->start(last));
    whole_[first + 1] += weight;
    whole_[last] -= weight;
  }
  // By period: the sum over all spans of their weight and the time they have in it.
  std::vector<double> totals() const {
    std::vector<double> result(part_);
    double running = 0;
    for (std::size_t i = 0; i < result.size(); ++i) {
      running += whole_[i];
      result[i] += running * static_cast<double>(periods_->end(i) - periods_->start(i));
    }
    return result;
  }
  std::vector<double> values() const {
    auto result = totals();
    for (std::size_t i = 0; i < result.size(); ++i) result[i] /= static_cast<double>(periods_->end(i) - periods_->start(i));
    return result;
  }

 private:
  const Periods* periods_;
  std::vector<double> part_, whole_;
};

void write_text(std::ostringstream& out, std::string_view text) {
  std::string quoted;
  detail::append_json_text(quoted, text);
  out << quoted;
}
void write_number(std::ostringstream& out, double value) {
  // Three decimals are enough for a chart; sums leave 0.1 + 0.2 behind.
  const auto rounded = std::abs(value) < 1e12 ? std::round(value * 1000) / 1000 : value;
  if (!std::isfinite(rounded)) out << "null";
  else out << (rounded == 0 ? 0.0 : rounded);
}
void write_numbers(std::ostringstream& out, const std::vector<double>& values) {
  out << '[';
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (i) out << ',';
    write_number(out, values[i]);
  }
  out << ']';
}
void write_seconds(std::ostringstream& out, std::vector<std::int64_t>& times, double share) {
  if (times.empty()) {
    out << "null";
    return;
  }
  const auto at = times.begin() + static_cast<std::ptrdiff_t>(std::min(times.size() - 1, static_cast<std::size_t>(share * static_cast<double>(times.size()))));
  std::nth_element(times.begin(), at, times.end());
  write_number(out, static_cast<double>(*at) / static_cast<double>(kSecond));
}
std::int64_t milliseconds(std::int64_t time) { return Periods::floor_mod(time, 1000) == 0 ? time / 1000 : (time - Periods::floor_mod(time, 1000)) / 1000; }

}  // namespace

std::string ocel_object_attributes_json(const Ocel& log) {
  struct Attribute {
    std::set<std::string, std::less<>> different;
    bool many = false, numbers = true, any = false;
    std::size_t changes = 0;
    void take(const OcelValue& value) {
      if (!ocel_values::present(value)) return;
      any = true;
      double held;
      if (real_of(value, held) == nullptr) numbers = false;
      if (many) return;
      if (const auto* text = std::get_if<std::string>(&value); text && different.contains(*text)) return;
      different.insert(ocel_values::shown(value));
      if (different.size() > 1000) many = true, different.clear();
    }
  };
  struct Type {
    std::size_t objects = 0;
    std::vector<std::pair<std::string, Attribute>> attributes;  // in the order they are met
    Attribute& at(const std::string& name) {
      for (auto& [key, about] : attributes)
        if (key == name) return about;
      return attributes.emplace_back(name, Attribute{}).second;
    }
  };
  std::map<std::string, Type, std::less<>> types;
  Type* last = nullptr;
  const std::string* last_name = nullptr;
  for (const auto& object : log.objects) {
    if (last_name == nullptr || *last_name != object.type) last = &types[object.type], last_name = &object.type;
    ++last->objects;
    for (const auto& attribute : object.attributes) last->at(attribute.key).take(attribute.value);
  }
  if (!log.object_changes.empty()) {
    std::vector<Type*> type_of;
    ocel_ids::PlaceTable ids(log.objects.size());
    for (const auto& object : log.objects)
      if (ids.add(object.id) == type_of.size()) type_of.push_back(&types[object.type]);
    for (const auto& change : log.object_changes) {
      const auto place = ids.find(change.object_id);
      if (place == kNoValue) continue;
      auto& about = type_of[place]->at(change.field);
      about.take(change.value);
      ++about.changes;
    }
  }
  std::ostringstream out;
  out << "{\"family\":\"OCEL_OBJECT_ATTRIBUTES\",\"types\":[";
  bool first = true;
  for (const auto& [name, type] : types) {
    if (!std::exchange(first, false)) out << ',';
    out << "{\"object_type\":";
    write_text(out, name);
    out << ",\"objects\":" << type.objects << ",\"attributes\":[";
    bool next = false;
    for (const auto& [key, about] : type.attributes) {
      if (!about.any) continue;
      if (std::exchange(next, true)) out << ',';
      out << "{\"attribute\":";
      write_text(out, key);
      out << ",\"numbers\":" << (about.numbers ? "true" : "false") << ",\"different\":"
          << (about.many ? std::string("null") : std::to_string(about.different.size())) << ",\"changes\":" << about.changes << '}';
    }
    out << "]}";
  }
  out << "]}";
  return out.str();
}

std::string ocel_value_history_json(const Ocel& log, const OcelValueHistoryOptions& options) {
  auto told = told_of(log, options.object_type, options.attribute, options.whole);
  auto& [spans, names, choices, lives, in_log, in_progress, without, numbers, whole, least, most, begin, end] = told;
  if (begin == kNever) begin = end == std::numeric_limits<std::int64_t>::min() ? 0 : end;
  const Periods periods(begin, std::max(begin, end), std::max<std::size_t>(2, options.most_periods));
  const auto kind = told.kind(options);
  const bool amounts = kind == Told::Kind::kNumbers, own = kind == Told::Kind::kOwn;
  const auto by_use = told.by_use();

  std::ostringstream out;
  out.precision(15);
  out << "{\"family\":\"OCEL_VALUE_HISTORY\",\"object_type\":";
  write_text(out, options.object_type);
  out << ",\"attribute\":";
  write_text(out, options.attribute);
  out << ",\"kind\":\"" << (own ? "own" : amounts ? "numbers" : "values") << "\",\"objects\":" << in_log
      << ",\"in_progress\":" << in_progress << ",\"without_value\":" << without << ",\"ended_by\":[";
  for (std::size_t i = 0; i < std::min<std::size_t>(50, lives.ended_by.size()); ++i) {
    if (i) out << ',';
    write_text(out, lives.ended_by[i]);
  }
  out << "],\"step_ms\":" << periods.step / 1000 << ",\"end_ms\":" << milliseconds(periods.to) << ",\"starts_ms\":[";
  for (std::size_t i = 0; i < periods.count; ++i) out << (i ? "," : "") << milliseconds(periods.start(i));
  out << ']';

  if (amounts) {
    Average sum(periods), objects(periods);
    std::map<std::uint32_t, std::pair<Average, Average>> lines;
    std::map<std::uint32_t, double> ended;
    for (const auto& span : spans) {
      if (span.value == kNoValue) continue;
      const auto to = span.to == kNever ? periods.to : span.to;
      sum.add(span.from, to, span.number);
      objects.add(span.from, to);
      if (in_log <= options.most_objects) {
        auto& [value, there] = lines.try_emplace(span.row, Average(periods), Average(periods)).first->second;
        value.add(span.from, to, span.number);
        there.add(span.from, to);
        ended[span.row] = span.number;
      }
    }
    out << ",\"least\":";
    write_number(out, least);
    out << ",\"most\":";
    write_number(out, most);
    out << ",\"total\":";
    write_numbers(out, sum.values());
    out << ",\"having_it\":";
    write_numbers(out, objects.values());
    out << ",\"lines\":[";
    bool first = true;
    for (const auto& [row, line] : lines) {
      if (!std::exchange(first, false)) out << ',';
      out << "{\"object\":";
      write_text(out, log.objects[row].id);
      out << ",\"last\":";
      write_number(out, ended[row]);
      auto value = line.first.totals();
      const auto there = line.second.totals();
      for (std::size_t i = 0; i < value.size(); ++i)
        value[i] = there[i] > 0.5 ? value[i] / there[i] : std::numeric_limits<double>::quiet_NaN();
      out << ",\"average\":";
      write_numbers(out, value);
      out << '}';
    }
    out << ']';
  } else if (!own) {
    // By value, the most used ones; then the others as one, then the time without any.
    const auto shown = told.shown(options);
    std::vector<std::uint32_t> series(names.size(), static_cast<std::uint32_t>(shown));
    for (std::uint32_t i = 0; i < shown; ++i) series[by_use[i]] = i;
    struct About {
      std::vector<std::int64_t> stays, waits;
      std::size_t ended = 0;
    };
    std::vector<Average> averages(shown + 2, Average(periods));
    std::vector<About> abouts(shown + 2);
    for (const auto& span : spans) {
      const auto place = span.value == kNoValue ? shown + 1 : series[span.value];
      averages[place].add(span.from, span.to == kNever ? periods.to : span.to);
      auto& about = abouts[place];
      if (!span.last) about.stays.push_back(span.to - span.from);
      else if (span.to == kNever) about.waits.push_back(std::max<std::int64_t>(0, periods.to - span.from));
      else ++about.ended;
    }
    out << ",\"values\":[";
    bool first = true;
    for (std::size_t place = 0; place < shown + 2; ++place) {
      auto& about = abouts[place];
      if (about.stays.empty() && about.waits.empty() && about.ended == 0) continue;
      if (!std::exchange(first, false)) out << ',';
      out << "{\"value\":";
      if (place < shown) write_text(out, names.name(by_use[place]));
      else out << "null";
      if (place == shown) out << ",\"others\":" << by_use.size() - shown;
      out << ",\"average\":";
      write_numbers(out, averages[place].values());
      out << ",\"left\":" << about.stays.size() << ",\"typical_s\":";
      write_seconds(out, about.stays, 0.5);
      out << ",\"long_s\":";
      write_seconds(out, about.stays, 0.9);
      out << ",\"now\":" << about.waits.size() << ",\"waiting_s\":";
      write_seconds(out, about.waits, 0.5);
      out << ",\"ended\":" << about.ended << '}';
    }
    out << ']';
  }
  out << ",\"different\":" << names.size() << ",\"choices\":[";
  if (!amounts)
    for (std::size_t i = 0; i < std::min(options.most_choices, by_use.size()); ++i) {
      const auto& choice = choices[by_use[i]];
      out << (i ? ",[" : "[");
      write_text(out, names.name(by_use[i]));
      out << ',' << choice.ever << ',' << choice.first << ',' << choice.last << ']';
    }
  out << "]}";
  return out.str();
}

}  // namespace minera
