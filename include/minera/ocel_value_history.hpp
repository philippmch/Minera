#pragma once

#include "minera/ocel.hpp"

#include <cstddef>
#include <optional>
#include <string>
#include <vector>

// Round PY: the values of an object-centric log's objects over time: how many orders wait at which status, what a depot
// has in stock, and for how long. None of this has a counterpart in pm4py, which knows an object's first values alone.
namespace minera {

// The object types with their attributes, and what kind of values each has.
[[nodiscard]] std::string ocel_object_attributes_json(const Ocel& log);

struct OcelValueHistoryOptions {
  std::string object_type;
  std::string attribute;
  std::size_t most_periods = 130;
  std::size_t most_values = 8;    // with a series of their own; the others are one
  std::size_t most_objects = 12;  // up to so many objects with numbers have a series each
  std::size_t most_choices = 300;
};

// How many objects have each value (or, for numbers, their sum), averaged over each of up to `most_periods` periods, and
// how long objects stay at a value. An object counts from its first event or change until the step that ends it: one that
// most objects have no other step after. Throws std::invalid_argument for a type or attribute the log does not have.
[[nodiscard]] std::string ocel_value_history_json(const Ocel& log, const OcelValueHistoryOptions& options);

// Round PZ: why some objects stay longer at a value than others, and what follows it. For each value what it begins with
// and gives way to; for each thing the objects can be parted by (their attributes, the objects of other types they are
// with, those objects' attributes) how long each part usually stays; and the differences that are beyond chance.
[[nodiscard]] std::string ocel_value_reasons_json(const Ocel& log, const OcelValueHistoryOptions& options);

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
