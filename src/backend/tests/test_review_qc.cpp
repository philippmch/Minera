// Round QC: the objects under way when an object-centric log begins. Of "all events since the 5th of January" the orders
// taken in before lack their first steps, and are counted; a log that begins with its process has none.

#include "minera/ocel.hpp"
#include "minera/ocel_under_way.hpp"

#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}
void same(const std::string& text, const std::string& expected, const std::string& what) {
  check(text == expected, what + "\n  expected " + expected + "\n  got " + text);
}

// Minutes from the first of January.
std::string at(int minutes) {
  char text[32];
  const int day = minutes / 1440;
  std::snprintf(text, sizeof text, "2024-%02d-%02dT%02d:%02d:00Z", 1 + day / 28, 1 + day % 28, minutes / 60 % 24, minutes % 60);
  return text;
}

struct Maker {
  minera::Ocel log;
  int since = 0;  // events before are not in the export
  void event(const std::string& activity, int minutes, const std::vector<std::string>& objects) {
    if (minutes < since) return;
    const auto id = "e" + std::to_string(log.events.size());
    log.events.push_back({id, activity, at(minutes), {}});
    for (const auto& object : objects) log.relations.push_back({id, object, ""});
  }
};

// 400 orders, one an hour: taken in, checked 20 hours later, sent after 30 more. Each has a parcel, made when it is sent.
minera::Ocel orders(int since, bool walk_ins = false) {
  Maker made;
  made.since = since;
  for (int i = 0; i < 400; ++i) {
    const auto order = "O" + std::to_string(i), parcel = "P" + std::to_string(i);
    made.log.objects.push_back({order, "order \"A\"", {}});
    made.log.objects.push_back({parcel, "parcel", {}});
    const int begin = i * 60;
    // One in ten begins with the check at any time.
    if (!walk_ins || i % 10 != 0) made.event("Take in", begin, {order});
    made.event("Check", begin + 1'200, {order, order});
    made.event("Send", begin + 3'000, {order, parcel});
    made.event("Deliver", begin + 4'000, {parcel});
  }
  return made.log;
}

}  // namespace

int main() {
  same(minera::ocel_under_way_json(minera::Ocel{}), "[]", "an empty log");
  same(minera::ocel_under_way_json(orders(0)), "[]", "a log that begins with its process");
  // Since minute 7,000: 50 orders (67 to 116) have their "Take in" before and a step after; the parcels sent before and
  // delivered after are 17 (50 to 66).
  same(minera::ocel_under_way_json(orders(7'000)),
       R"([{"object_type":"order \"A\"","objects":333,"under_way":50,"start":"Take in","start_objects":283},)"
       R"({"object_type":"parcel","objects":350,"under_way":17,"start":"Send","start_objects":333}])",
       "all events since a day");
  same(minera::ocel_under_way_json(orders(0, true)), "[]", "orders that begin with the check at any time are not under way");
  if (failures == 0) std::cout << "review QC: all checks passed\n";
  return failures == 0 ? 0 : 1;
}
