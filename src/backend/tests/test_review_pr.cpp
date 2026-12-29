// Round PR: numbers are read from a table's events, sorted on several threads,
// and a step between thousands of different surroundings is split quickly.
//
// - coded_columns holds, of every kind of column, what the frame's rows hold.
// - Many plain numbers are sorted as numpy sorts them, equal ones too.
// - Labels are split into the same groups as before the round (pinned from the
//   server of round PQ).

#include "../coded_columns.hpp"
#include "../frame_cells.hpp"
#include "../numpy_object_sort.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/label_splitting.hpp"

#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace {

using minera::detail::CodedColumn;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// The same numbers with every compiler.
class Numbers {
 public:
  explicit Numbers(std::uint64_t seed) : state_(seed) {}
  std::size_t below(std::size_t most) {
    state_ = state_ * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<std::size_t>((state_ >> 33) % most);
  }

 private:
  std::uint64_t state_;
};

minera::EventLog opened(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "step";
  options.timestamp_column = "at";
  options.resource_column = "clerk";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

void columns() {
  Numbers number(7);
  const std::vector<std::string> steps = {"1", "1.0", "2", "x"}, clerks = {"ann", "", "bob", "7"}, mixed = {"1", "01", "1.0", "", "x", "True"},
                                 levels = {"1", "2.0", "2", "", "-0"}, yes = {"True", "False", "true"};
  std::string text = "case_id,step,at,clerk,mixed,level,paid,due,team\n";
  for (int c = 0; c < 900; ++c)
    for (std::size_t e = 0, events = 1 + number.below(6); e < events; ++e) {
      const auto pick = [&](const std::vector<std::string>& of) { return of[number.below(of.size())]; };
      text += "k" + std::to_string(c) + "," + pick(steps);
      text += ",2024-03-" + std::to_string(10 + number.below(18)) + "T1" + std::to_string(number.below(10)) + ":30:00" + (number.below(3) ? "" : ".5");
      text += "," + pick(clerks);
      text += "," + pick(mixed);
      text += "," + pick(levels);
      text += "," + pick(yes);
      text += number.below(5) ? ",2024-04-1" + std::to_string(number.below(10)) : ",";
      text += number.below(4) ? ",north\n" : ",\n";
    }
  const auto log = opened(text);
  const std::set<std::string> keys = {"concept:name", "step", "at", "time:timestamp", "clerk", "mixed", "level", "paid", "due", "team", "case_id", "case:concept:name"};
  const auto coded = minera::detail::coded_columns(log, keys);
  check(coded.has_value(), "every column has its numbers");
  if (!coded) return;
  const auto frame = minera::dataframe_frame_event_log(log, keys);
  for (const auto& key : keys) {
    const auto& column = coded->at(key);
    std::size_t row = 0, wrong = 0, missing = 0;
    for (std::size_t t = 0; t < frame.traces.size(); ++t)
      for (const auto& event : frame.traces[t].events) {
        const auto cell = minera::frame_row_scalar(frame, frame.traces[t], event, key);
        const bool none = !cell || minera::python::is_missing(*cell);
        missing += none;
        if (column.cases) wrong += column.codes[row] != t;
        else if (column.times) wrong += none ? column.instants[row] != CodedColumn::kNoTime
                                             : column.instants[row] != minera::detail::coded_nanoseconds(cell->date);
        else if (none) wrong += column.codes[row] != CodedColumn::kMissing;
        else wrong += column.codes[row] == CodedColumn::kMissing || !minera::python::equal(column.values[column.codes[row]], *cell);
        ++row;
      }
    check(row == coded->rows && wrong == 0, key + ": " + std::to_string(wrong) + " of " + std::to_string(row) + " rows differ");
    check(column.missing == (missing > 0), key + ": whether cells are missing");
    std::set<std::string> different;
    for (const auto& value : column.values) different.insert(minera::python::identity(value));
    check(different.size() == column.values.size(), key + ": a code for each value");
  }
}

void sorting() {
  for (const std::size_t count : {std::size_t{0}, std::size_t{1}, std::size_t{40}, std::size_t{5000}, std::size_t{260000}})
    for (const std::size_t values : {std::size_t{1}, std::size_t{3}, std::size_t{900}, std::size_t{1} << 30}) {
      Numbers number(count + values);
      std::vector<minera::detail::KeyedRow<std::int64_t>> rows;
      std::vector<std::int64_t> keys;
      for (std::size_t i = 0; i < count; ++i) {
        keys.push_back(static_cast<std::int64_t>(i % 5 ? number.below(values) : i % values));
        rows.push_back({keys.back(), static_cast<std::uint32_t>(i)});
      }
      const auto order = minera::detail::numpy_object_quick_argsort(
          count, [&](std::size_t a, std::size_t b) { return keys[a] < keys[b] ? -1 : keys[b] < keys[a] ? 1 : 0; });
      minera::detail::numpy_quick_sort_rows(rows);
      bool same = true;
      for (std::size_t i = 0; i < count; ++i) same = same && rows[i].row == order[i];
      check(same, std::to_string(count) + " rows of " + std::to_string(values) + " values sorted");
    }
}

// Cases of 6 to 24 steps, each followed by one of eight others.
std::string ward(std::size_t cases) {
  Numbers number(cases);
  std::string text = "case_id,step,at,clerk\n";
  for (std::size_t c = 0; c < cases; ++c) {
    std::size_t step = 0;
    for (std::size_t e = 0, events = 6 + number.below(19); e < events; ++e) {
      text += "p" + std::to_string(c) + ",Step " + static_cast<char>('A' + step);
      text += ",2024-03-" + std::to_string(10 + e / 10) + " 1" + std::to_string(e % 10) + ":00:00,ann\n";
      const auto by = number.below(8);
      step = (step * 7 + std::min(by, number.below(8)) * 3 + 1) % 25;
    }
  }
  return text;
}

std::string groups_of(const minera::EventLog& log, std::size_t around, double least) {
  minera::LabelSplittingOptions options;
  options.activity_key = options.target_key = "concept:name";
  options.prefix_length = options.suffix_length = around;
  options.min_edge_weight = least;
  const minera::LabelSplit split(log, options);
  std::map<std::string, std::size_t> events;
  std::uint64_t mixed = 1469598103934665603ULL;
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size(); ++e) {
      const auto* label = split.label(t, e);
      ++events[label ? *label : ""];
      for (const char c : label ? *label : std::string("?")) mixed = (mixed ^ static_cast<unsigned char>(c)) * 1099511628211ULL;
    }
  return std::to_string(events.size()) + " labels, " + std::to_string(split.changed()) + " events, " + std::to_string(mixed);
}

void labels(bool tell) {
  const auto small = opened(ward(700)), large = opened(ward(9000));
  const std::vector<std::pair<std::string, std::string>> all = {
      {groups_of(small, 2, 0.5), "1809 labels, 10665 events, 6051114033849833876"}, {groups_of(small, 1, 0.5), "1548 labels, 10665 events, 14020291173755243130"}, {groups_of(small, 70, 0.4), "4254 labels, 10665 events, 18330242496318504483"}, {groups_of(large, 2, 0.5), "195 labels, 129674 events, 10454707877125879674"}};
  for (const auto& [found, expected] : all) {
    if (tell) std::cout << found << '\n';
    check(found == expected, "split: " + found + " instead of " + expected);
  }
}

}  // namespace

int main(int count, char** arguments) {
  if (count > 1 && std::string(arguments[1]) == "ward") {
    std::cout << ward(static_cast<std::size_t>(std::stoul(arguments[2])));
    return 0;
  }
  columns();
  sorting();
  labels(count > 1);
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PR: all checks passed\n";
  return 0;
}
