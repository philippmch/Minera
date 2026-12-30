// Round RG: the numbers of an object-centric log keep their digits where one type's objects become a log of their own:
// a price of 644.48 stood as 644.48000000000002 on every page of it.

#include "minera/ocel.hpp"
#include "minera/ocel_transform.hpp"

#include <cstdlib>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
  const std::vector<std::pair<double, std::string>> numbers{
      {644.48, "644.48"}, {5.0, "5"}, {100000.0, "100000"}, {-0.1, "-0.1"}, {0.1 + 0.2, "0.30000000000000004"},
      {1.0 / 3, "0.3333333333333333"}, {1e300, "1e+300"}, {123456789.125, "123456789.125"}};
  minera::Ocel log;
  for (std::size_t k = 0; k < numbers.size(); ++k) {
    const auto id = std::to_string(k);
    log.objects.push_back({"o" + id, "orders", {{"price", numbers[k].first}}});
    log.events.push_back({"e" + id, "place order", "2024-01-0" + std::to_string(k + 1) + "T08:00:00Z", {{"paid", numbers[k].first}}});
    log.relations.push_back({"e" + id, "o" + id, ""});
  }
  const auto flat = minera::flatten_ocel_to_event_log(log, "orders");
  int failures = 0, seen = 0;
  const auto check = [&](const auto& attributes, const std::string& key, const std::pair<double, std::string>& number) {
    for (const auto& attribute : attributes) {
      if (attribute.key != key) continue;
      ++seen;
      if (attribute.value == number.second && std::strtod(attribute.value.c_str(), nullptr) == number.first) continue;
      ++failures;
      std::cerr << "FAIL: " << key << " is " << attribute.value << ", not " << number.second << '\n';
    }
  };
  for (const auto& trace : flat.traces) {
    const auto& number = numbers.at(std::stoul(trace.case_id.substr(1)));
    check(trace.attributes, "price", number);
    for (const auto& event : trace.events) check(event.attributes, "paid", number);
  }
  if (seen < static_cast<int>(2 * numbers.size())) { ++failures; std::cerr << "FAIL: only " << seen << " numbers seen\n"; }
  return failures ? 1 : 0;
}
