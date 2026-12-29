// Object attributes whose values change while the object lives (OCEL 2.0's object changes): a parcel's status, a truck's
// mileage. A classic event log has no such thing: its cases have one value, and pm4py's flattening keeps the first.
// Round PW: the app shows each event with the values its object has by then.
#pragma once

#include "minera/ocel.hpp"
#include "minera/timestamp.hpp"
#include "ocel_frame_types.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace minera::ocel_values {

inline bool missing(const OcelValue& value) {
  if (std::holds_alternative<std::nullptr_t>(value)) return true;
  const auto* number = std::get_if<double>(&value);
  return number != nullptr && std::isnan(*number);
}

// A value that says something: an empty text stands for none.
inline bool present(const OcelValue& value) {
  const auto* text = std::get_if<std::string>(&value);
  return text != nullptr ? !text->empty() : !missing(value);
}

// The text a value is shown as. JSON files give 3 as 3.0; both are one value here.
inline std::string shown(const OcelValue& value) {
  const auto* number = std::get_if<double>(&value);
  if (number != nullptr && std::trunc(*number) == *number && std::abs(*number) < 1e15)
    return std::to_string(static_cast<std::int64_t>(*number));
  return ocel_frame::python_str(value);
}

// 5 and 5.0 are one value: a column of numbers mixes them by its missing cells.
inline bool same(const OcelValue& a, const OcelValue& b) {
  if (missing(a) || missing(b)) return missing(a) && missing(b);
  const auto number = [](const OcelValue& value) -> const double* { return std::get_if<double>(&value); };
  const auto whole = [](const OcelValue& value) -> const std::int64_t* { return std::get_if<std::int64_t>(&value); };
  if (const auto *i = whole(a), *j = whole(b); i != nullptr && j != nullptr) return *i == *j;
  if ((number(a) != nullptr || whole(a) != nullptr) && (number(b) != nullptr || whole(b) != nullptr)) {
    const auto real = [&](const OcelValue& value) { return number(value) ? *number(value) : static_cast<double>(*whole(value)); };
    return real(a) == real(b);
  }
  return a == b;
}

// What one object's attribute is from a time on.
struct Step {
  std::int64_t time = 0;  // microseconds
  std::uint32_t field = 0;
  const OcelObjectChange* change = nullptr;
};

// The changes of a log's objects, by object and in the order of time. A change without a readable time is left out.
class Changes {
 public:
  explicit Changes(const Ocel& log) : log_(log) {
    const auto& rows = log.object_changes;
    start_.assign(log.objects.size() + 1, 0);
    if (rows.empty()) return;
    ocel_ids::PlaceTable ids(log.objects.size());
    for (const auto& object : log.objects) ids.add(object.id);
    // An id listed twice has no row of its own: such a log has no numbers for its objects.
    if (ids.size() != log.objects.size()) return;
    std::vector<std::uint32_t> object(rows.size(), ocel_ids::kNoPlace);
    std::vector<std::int64_t> time(rows.size());
    detail::in_parallel_parts(rows.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i) {
        const auto parsed = parse_timestamp_microseconds(rows[i].timestamp);
        if (!parsed) continue;
        time[i] = *parsed;
        object[i] = ids.find(rows[i].object_id);
      }
    });
    std::map<std::string_view, std::uint32_t> known;
    std::vector<std::uint32_t> field(rows.size());
    for (std::size_t i = 0; i < rows.size(); ++i) {
      if (object[i] == ocel_ids::kNoPlace) continue;
      if (i > 0 && object[i - 1] != ocel_ids::kNoPlace && rows[i].field == rows[i - 1].field) {
        field[i] = field[i - 1];
      } else {
        const auto [at, added] = known.emplace(rows[i].field, static_cast<std::uint32_t>(fields_.size()));
        if (added) fields_.push_back(rows[i].field);
        field[i] = at->second;
      }
      ++start_[object[i] + 1];
    }
    for (std::size_t i = 1; i < start_.size(); ++i) start_[i] += start_[i - 1];
    steps_.resize(start_.back());
    auto next = start_;
    for (std::size_t i = 0; i < rows.size(); ++i)
      if (object[i] != ocel_ids::kNoPlace) steps_[next[object[i]]++] = {time[i], field[i], &rows[i]};
    detail::in_parallel_parts(log.objects.size(), 5'000, [&](std::size_t begin, std::size_t end) {
      const auto earlier = [](const Step& a, const Step& b) { return a.time < b.time; };
      for (auto row = begin; row < end; ++row)
        if (const auto from = steps_.begin() + static_cast<std::ptrdiff_t>(start_[row]),
            to = steps_.begin() + static_cast<std::ptrdiff_t>(start_[row + 1]);
            !std::is_sorted(from, to, earlier))
          std::stable_sort(from, to, earlier);
    });
  }

  const std::vector<std::string>& fields() const { return fields_; }
  // The changes of the object in this row of the log.
  std::pair<const Step*, const Step*> of(std::size_t row) const {
    return {steps_.data() + start_[row], steps_.data() + start_[row + 1]};
  }
  // The value the object has before its first change, by field; null where it has none.
  std::vector<const OcelAttribute*> first_values(std::size_t row) const {
    std::vector<const OcelAttribute*> values(fields_.size());
    for (const auto& attribute : log_.objects[row].attributes)
      for (std::size_t field = 0; field < fields_.size(); ++field)
        if (values[field] == nullptr && attribute.key == fields_[field]) values[field] = &attribute;
    return values;
  }

  // Calls seen(field, step) for each change of the object that gives a field another value than it had.
  template <class Seen>
  void each_other_value(std::size_t row, const Seen& seen) const {
    const auto [from, to] = of(row);
    if (from == to) return;
    std::vector<const OcelValue*> now(fields_.size());
    const auto first = first_values(row);
    for (std::size_t field = 0; field < first.size(); ++field)
      if (first[field] != nullptr && !missing(first[field]->value)) now[field] = &first[field]->value;
    for (auto step = from; step != to; ++step) {
      auto& value = now[step->field];
      if (value != nullptr && !missing(*value) && !same(*value, step->change->value)) seen(step->field, *step);
      value = &step->change->value;
    }
  }

  // By field: whether some object of the type has it with two values, one after the other.
  std::vector<char> changing(const std::vector<std::uint32_t>& rows) const {
    std::vector<std::atomic<char>> found(fields_.size());
    detail::in_parallel_parts(rows.size(), 5'000, [&](std::size_t begin, std::size_t end) {
      for (auto i = begin; i < end; ++i)
        each_other_value(rows[i], [&](std::uint32_t field, const Step&) { found[field].store(1, std::memory_order_relaxed); });
    });
    std::vector<char> result;
    for (const auto& value : found) result.push_back(value.load());
    return result;
  }

 private:
  const Ocel& log_;
  std::vector<std::string> fields_;
  std::vector<std::size_t> start_;
  std::vector<Step> steps_;
};

}  // namespace minera::ocel_values
