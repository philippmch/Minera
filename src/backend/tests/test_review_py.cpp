// Round PY: an object-centric log's values over time.
// - How many objects have which value in each period, how long they stay at one, and how many are at one when the log ends.
// - The objects of a type by a value they have, had or end with.

#include "minera/ocel.hpp"
#include "minera/ocel_value_history.hpp"

#include <iostream>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}
void same(const std::string& got, const std::string& expected, const std::string& what) {
  check(got == expected, what + "\n  got      " + got + "\n  expected " + expected);
}
template <typename Work>
void refuses(Work&& work, const std::string& what) {
  try {
    work();
    check(false, what + ": is refused");
  } catch (const std::invalid_argument&) {
  }
}

minera::Ocel sample() {
  minera::Ocel log;
  const auto event = [&](const std::string& id, const std::string& activity, const std::string& time, const std::string& order) {
    log.events.push_back({id, activity, time, {}});
    log.relations.push_back({id, order, ""});
  };
  const auto object = [&](const std::string& id, const std::string& type, const std::string& field, minera::OcelValue value) {
    log.objects.push_back({id, type, {}});
    log.objects.back().attributes.push_back({field, std::move(value)});
  };
  const auto change = [&](const std::string& id, const std::string& type, const std::string& time, const std::string& field, minera::OcelValue value) {
    minera::OcelObjectChange made;
    made.object_id = id, made.object_type = type, made.timestamp = time, made.field = field, made.value = std::move(value);
    log.object_changes.push_back(std::move(made));
  };
  event("e1", "create", "2024-01-01T00:00:00Z", "o1");
  event("e2", "create", "2024-01-01T12:00:00Z", "o3");
  event("e3", "create", "2024-01-02T00:00:00Z", "o2");
  event("e4", "close", "2024-01-03T00:00:00Z", "o1");
  event("e5", "close", "2024-01-04T00:00:00Z", "o3");
  log.relations.push_back({"e1", "d1", ""});
  log.relations.push_back({"e5", "d1", ""});
  object("o1", "order", "status", std::string("open"));
  object("o2", "order", "status", std::string());
  object("o3", "order", "status", std::string("open"));
  object("d1", "depot", "stock", std::int64_t{10});
  change("o1", "order", "2024-01-02T12:00:00Z", "status", std::string("paid"));
  change("o2", "order", "2024-01-03T00:00:00Z", "status", std::string("open"));
  // 20 and 20.0 are one value.
  change("d1", "depot", "2024-01-02T00:00:00Z", "stock", 20.0);
  change("d1", "depot", "2024-01-03T00:00:00Z", "stock", std::int64_t{20});
  return log;
}

std::string of(const minera::Ocel& log, const std::string& type, const std::string& attribute) {
  minera::OcelValueHistoryOptions options;
  options.object_type = type;
  options.attribute = attribute;
  options.most_periods = 3;
  return minera::ocel_value_history_json(log, options);
}

void histories() {
  const auto log = sample();
  same(minera::ocel_object_attributes_json(log),
       R"({"family":"OCEL_OBJECT_ATTRIBUTES","types":[{"object_type":"depot","objects":1,"attributes":[{"attribute":"stock","numbers":true,"different":2,"changes":2}]},)"
       R"({"object_type":"order","objects":3,"attributes":[{"attribute":"status","numbers":false,"different":2,"changes":2}]}]})",
       "the attributes by type");
  // o1 is open for a day and a half, then paid until it closes. o3 is open from noon of the first day until it closes.
  // o2 has no status on the second day, and is open when the log ends.
  same(of(log, "order", "status"),
       R"({"family":"OCEL_VALUE_HISTORY","object_type":"order","attribute":"status","kind":"values","objects":3,"in_progress":1,"without_value":0,"ended_by":["close"],)"
       R"("step_ms":86400000,"end_ms":1704326400000,"starts_ms":[1704067200000,1704153600000,1704240000000],"values":[)"
       R"({"value":"open","average":[1.5,1.5,2],"left":1,"typical_s":129600,"long_s":129600,"now":1,"waiting_s":86400,"ended":1},)"
       R"({"value":"paid","average":[0,0.5,0],"left":0,"typical_s":null,"long_s":null,"now":0,"waiting_s":null,"ended":1},)"
       R"({"value":null,"average":[0,1,0],"left":1,"typical_s":86400,"long_s":86400,"now":0,"waiting_s":null,"ended":0}],)"
       R"("different":2,"choices":[["open",3,3,2],["paid",1,0,1]]})",
       "how many orders are at each status");
  same(of(log, "depot", "stock"),
       R"({"family":"OCEL_VALUE_HISTORY","object_type":"depot","attribute":"stock","kind":"numbers","objects":1,"in_progress":0,"without_value":0,"ended_by":["close"],)"
       R"("step_ms":86400000,"end_ms":1704326400000,"starts_ms":[1704067200000,1704153600000,1704240000000],"least":10,"most":20,"total":[10,20,20],"having_it":[1,1,1],)"
       R"("lines":[{"object":"d1","last":20,"average":[10,20,20]}],"different":2,"choices":[]})",
       "a number over time");
  refuses([&] { (void)of(log, "order", "stock"); }, "an attribute the type does not have");
  refuses([&] { (void)of(log, "truck", "status"); }, "a type the log does not have");
  // Without a single event or date there is nothing to divide by.
  minera::Ocel bare;
  bare.objects.push_back({"o1", "order", {}});
  bare.objects.back().attributes.push_back({"status", std::string("open")});
  check(of(bare, "order", "status").find(R"("objects":0,)") != std::string::npos, "a log without events");
}

std::string kept(const minera::OcelObjectValueFilter& filter) {
  const auto log = minera::filter_ocel_object_values(sample(), filter);
  std::set<std::string> objects, events;
  for (const auto& object : log.objects) objects.insert(object.id);
  for (const auto& event : log.events) events.insert(event.id);
  std::string text;
  for (const auto& id : objects) text += id + ' ';
  text += '|';
  for (const auto& id : events) text += ' ' + id;
  return text;
}

void filters() {
  using Moment = minera::OcelValueMoment;
  minera::OcelObjectValueFilter filter;
  filter.object_type = "order", filter.attribute = "status";
  filter.values = {"open"};
  same(kept(filter), "d1 o2 o3 | e2 e3 e5", "open at last, with the depot of their events");
  filter.moment = Moment::kFirst;
  same(kept(filter), "d1 o1 o2 o3 | e1 e2 e3 e4 e5", "open at first: an empty value is none");
  filter.moment = Moment::kEver, filter.values = {"paid"};
  same(kept(filter), "d1 o1 | e1 e4", "ever paid");
  filter.positive = false;
  same(kept(filter), "d1 o2 o3 | e2 e3 e5", "never paid");
  filter.values = {""}, filter.positive = true;
  same(kept(filter), "|", "none is without any value");
  minera::OcelObjectValueFilter stock;
  stock.object_type = "depot", stock.attribute = "stock", stock.at_least = 15;
  same(kept(stock), "d1 o1 o3 | e1 e5", "a stock of 15 or more at last");
  stock.moment = Moment::kFirst;
  same(kept(stock), "|", "not at first");
  stock.moment = Moment::kLast, stock.at_least.reset(), stock.values = {"20"};
  same(kept(stock), "d1 o1 o3 | e1 e5", "a number by its text");
  stock.at_most = 5;
  refuses([&] { (void)kept(stock); }, "values and a limit at once");
  refuses([&] { (void)kept({.object_type = "order", .attribute = "status", .values = {}, .at_least = {}, .at_most = {}}); }, "neither");
  refuses([&] { (void)kept({.object_type = "truck", .attribute = "status", .values = {"open"}, .at_least = {}, .at_most = {}}); }, "an unknown type");
}

}  // namespace

int main() {
  histories();
  filters();
  if (failures == 0) std::cout << "review PY: all checks passed\n";
  return failures == 0 ? 0 : 1;
}
