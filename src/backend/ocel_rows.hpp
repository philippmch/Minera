// What the object-centric writers share: a log's rows by id, and tables written on several threads.
#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <numeric>
#include <ostream>
#include <span>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

namespace minera::ocel_rows {

// The rows of a table by an id they name, each id's in the table's order
// (round OJ: one list for all ids; before, a list of its own for each of
// 665,000 events).
template <typename Row>
class RowsById {
 public:
  template <typename Key>
  RowsById(const std::vector<Row>& rows, const Key& key) {
    std::vector<std::uint32_t> place(rows.size());
    for (std::size_t i = 0; i < rows.size(); ++i)
      place[i] = i != 0 && key(rows[i]) == key(rows[i - 1]) ? place[i - 1] : ids_.add(key(rows[i]));
    start_.resize(ids_.size() + 1);
    for (const auto id : place) ++start_[id + 1];
    std::partial_sum(start_.begin(), start_.end(), start_.begin());
    rows_.resize(rows.size());
    auto next = start_;
    for (std::size_t i = 0; i < rows.size(); ++i) rows_[next[place[i]]++] = &rows[i];
  }

  [[nodiscard]] std::span<const Row* const> of(std::string_view id) const {
    const auto place = ids_.find(id);
    if (place == ocel_ids::kNoPlace) return {};
    return std::span<const Row* const>(rows_).subspan(start_[place], start_[place + 1] - start_[place]);
  }

 private:
  ocel_ids::PlaceTable ids_;
  std::vector<std::size_t> start_;  // by place, and one past the last
  std::vector<const Row*> rows_;
};

// Writes rows [0, count) with write(out, row): in parts, on up to four
// threads, put together in order (round OJ). `write` may only read what the
// rows share; the first row's error in order is the one thrown.
template <typename Out, typename Write>
void write_rows(Out& out, std::size_t count, const Write& write) {
  constexpr std::size_t kEach = 5'000;
  if (count < 2 * kEach) {
    for (std::size_t row = 0; row < count; ++row) write(out, row);
    return;
  }
  // Some hundred thousand rows at a time, so that the parts take little memory beside the text.
  constexpr std::size_t kRound = 200'000;
  for (std::size_t from = 0; from < count; from += kRound) {
    const auto rows = std::min(kRound, count - from);
    std::vector<std::pair<std::size_t, std::string>> parts;
    std::mutex mutex;
    detail::in_parallel_parts(rows, kEach, [&](std::size_t begin, std::size_t end) {
      std::ostringstream part;
      part.imbue(out.getloc());
      part.precision(out.precision());
      for (std::size_t row = begin; row < end; ++row) write(part, from + row);
      auto text = std::move(part).str();
      const std::lock_guard<std::mutex> lock(mutex);
      parts.emplace_back(begin, std::move(text));
    });
    std::sort(parts.begin(), parts.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (const auto& [begin, text] : parts) out.write(text.data(), static_cast<std::streamsize>(text.size()));
  }
}

}  // namespace minera::ocel_rows
