#pragma once

#include "minera/ocel.hpp"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

// Round PY: the values of an object-centric log's objects over time: how many orders wait at which status, what a depot
// has in stock, and for how long. None of this has a counterpart in pm4py, which knows an object's first values alone.
namespace minera {

// The object types with their attributes, and what kind of values each has.
[[nodiscard]] std::string ocel_object_attributes_json(const Ocel& log);

// Round QB: what a log of some objects of another log cannot tell by itself. Repairs that all wait for their part end with
// the same step, as if it ended them, and the log ends with the last of these steps: none of them would be waiting.
struct OcelWholeLog {
  std::vector<std::string> ended_by;   // the steps that end an object of the type there; none others do here
  std::optional<std::int64_t> until;   // when that log ends, in microseconds
};

struct OcelValueHistoryOptions {
  std::string object_type;
  std::string attribute;
  std::size_t most_periods = 130;
  std::size_t most_values = 8;    // with a series of their own; the others are one
  std::size_t most_objects = 12;  // up to so many objects with numbers have a series each
  std::size_t most_choices = 300;
  std::optional<OcelWholeLog> whole;  // the log these objects were taken from
};

// How many objects have each value (or, for numbers, their sum), averaged over each of up to `most_periods` periods, and
// how long objects stay at a value. An object counts from its first event or change until the step that ends it: one that
// most objects have no other step after. Throws std::invalid_argument for a type or attribute the log does not have.
[[nodiscard]] std::string ocel_value_history_json(const Ocel& log, const OcelValueHistoryOptions& options);

// Round PZ: why some objects stay longer at a value than others, and what follows it. For each value what it begins with
// and gives way to; for each thing the objects can be parted by (their attributes, the objects of other types they are
// with, those objects' attributes) how long each part usually stays; and the differences that are beyond chance.
[[nodiscard]] std::string ocel_value_reasons_json(const Ocel& log, const OcelValueHistoryOptions& options);

// Round QA: the objects one of these differences speaks of: those that had `value` in the group, as it was when the value
// began, and gave it up again, or with `next` went on to that value from there.
struct OcelValueGroup {
  std::string object_type;
  std::string attribute;
  std::string value;
  std::optional<std::string> next;
  bool still = false;         // those that still have it when the log ends, for longer than hardly any ever had it
  std::string by_type;        // the way to part them: an object type and an attribute of it; "" for the objects themselves
  std::string by_attribute;
  std::optional<std::string> name;    // the group: its name, or for a number its limits
  std::optional<double> from, below;
  std::optional<OcelWholeLog> whole;
};

// By row of the log's objects, 1 for those. Throws std::invalid_argument where the log has no such value or group.
[[nodiscard]] std::vector<char> ocel_objects_of_value_group(const Ocel& log, const OcelValueGroup& group);

// These objects (by row, 1 to keep), all of one type, their events, and the objects of the other types in these events.
[[nodiscard]] Ocel ocel_log_of_objects(const Ocel& log, const std::string& object_type, const std::vector<char>& kept);

enum class OcelValueMoment { kEver, kFirst, kLast };

struct OcelObjectValueFilter {
  std::string object_type;
  std::string attribute;
  std::vector<std::string> values;  // as they are shown; "" for an object without any value
  std::optional<double> at_least, at_most;
  OcelValueMoment moment = OcelValueMoment::kLast;
  bool positive = true;  // false: the objects of the type that do not match
};

// The matching objects of one type, their events, and the objects of the other types in these events.
[[nodiscard]] Ocel filter_ocel_object_values(const Ocel& log, const OcelObjectValueFilter& filter);

}  // namespace minera
