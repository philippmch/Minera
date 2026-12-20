// Round LZ: an XES frame column's pandas type without building its cells.
//
// xes_frame_dtype reads only the first pass of xes_frame_cells (each cell's
// kind and the column's dtype); the column checks of an XES open use it.
// It gives xes_frame_cells' dtype for every column, and nullopt where that
// gives nullopt, with and without big ints.

#include "../xes_frame_typed.hpp"

#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

using Cell = std::optional<EventAttribute>;

Cell text(std::string value) { return typed_event_attribute("k", std::move(value), AttributeKind::kString, false, {}); }
Cell none() { return typed_event_attribute("k", "", AttributeKind::kString, true, {}); }
Cell integer(std::int64_t value) {
  return typed_event_attribute("k", std::to_string(value), AttributeKind::kInt, false, NativeAttributeValue(value));
}
Cell natural(std::uint64_t value) {
  return typed_event_attribute("k", std::to_string(value), AttributeKind::kInt, false, NativeAttributeValue(value));
}
Cell real(double value) {
  return typed_event_attribute("k", std::to_string(value), AttributeKind::kFloat, false, NativeAttributeValue(value));
}
Cell truth(bool value) {
  return typed_event_attribute("k", value ? "true" : "false", AttributeKind::kBoolean, false, NativeAttributeValue(value));
}
Cell date(std::string value) { return typed_event_attribute("k", std::move(value), AttributeKind::kDate, false, {}); }
Cell gap() { return std::nullopt; }

}  // namespace

int main() {
  const std::vector<std::pair<std::string, std::vector<Cell>>> columns = {
      {"texts", {text("a"), text("b"), text("a")}},
      {"texts with a gap", {text("a"), gap(), text("b")}},
      {"texts with None", {text("a"), none(), text("b")}},
      {"ints", {integer(1), integer(-2), integer(3)}},
      {"ints with a gap", {integer(1), gap(), integer(3)}},
      {"ints and floats", {integer(1), real(2.5)}},
      {"floats", {real(1.5), real(-0.25)}},
      {"booleans", {truth(true), truth(false)}},
      {"booleans with a gap", {truth(true), gap()}},
      {"dates", {date("2024-01-01T00:00:00.000+00:00"), date("2024-01-02T10:30:00.000+01:00")}},
      {"dates with a gap", {date("2024-01-01T00:00:00.000+00:00"), gap()}},
      {"dates beside text", {date("2024-01-01T00:00:00.000+00:00"), text("x")}},
      {"an unreadable date", {date("2024-01-01T00:00:00.000+00:00"), date("not a date")}},
      {"None alone", {none(), none()}},
      {"None and a gap", {none(), gap()}},
      {"gaps alone", {gap(), gap()}},
      {"an int past int64", {natural(std::uint64_t{1} << 63), integer(1)}},
      {"an int past int64 beside a negative one", {natural(std::uint64_t{1} << 63), integer(-1)}},
      {"a negative int, an int past int64, then None", {integer(-1), natural(std::uint64_t{1} << 63), none()}},
      {"an int past int64 beside a float", {natural(std::uint64_t{1} << 63), real(0.5)}},
  };
  std::size_t typed = 0, outside = 0;
  for (const auto& [name, cells] : columns) {
    EventTable table;
    table.columns = {"k"};
    for (const auto& cell : cells) table.rows.push_back({cell});
    for (const bool big_ints : {false, true}) {
      detail::XesFrameDtype from_cells{};
      const auto built = detail::xes_frame_cells(table, 0, false, &from_cells, big_ints);
      const auto read = detail::xes_frame_dtype(table, 0, big_ints);
      const std::string what = name + (big_ints ? " (big ints)" : "");
      check(built.has_value() == read.has_value(), what + ": both read the column or neither");
      if (built && read) {
        ++typed;
        check(*read == from_cells, what + ": the same dtype as its cells' (" + std::to_string(int(*read)) + " vs " +
                                       std::to_string(int(from_cells)) + ")");
        detail::XesFrameDtype polars{};
        (void)detail::xes_frame_cells(table, 0, true, &polars, big_ints);
        check(polars == *read, what + ": Polars' copy is typed alike");
      } else {
        ++outside;
      }
    }
  }
  check(typed > 30 && outside >= 2, "columns typed and outside the model: " + std::to_string(typed) + ", " +
                                        std::to_string(outside));
  // A cell past the column count is a gap, as in xes_frame_cells.
  EventTable ragged;
  ragged.columns = {"a", "b"};
  ragged.rows = {{integer(1), integer(2)}, {integer(3)}};
  detail::XesFrameDtype ragged_cells{};
  (void)detail::xes_frame_cells(ragged, 1, false, &ragged_cells);
  check(detail::xes_frame_dtype(ragged, 1) == ragged_cells && ragged_cells == detail::XesFrameDtype::kFloat,
        "a short row's cell is a gap");
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LZ checks passed\n";
  return 0;
}
