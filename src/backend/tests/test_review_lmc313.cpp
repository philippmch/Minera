// Round LM-C313: one type's objects as a log with what the objects of the other types say of them: who did each step, whose
// order it is, how many items it has and who supplies them. Without related_objects the log is what it was.

#include "minera/ocel.hpp"
#include "minera/ocel_transform.hpp"

#include <algorithm>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}
void same(const std::string& text, const std::string& expected, const std::string& what) {
  check(text == expected, what + "\n  expected " + expected + "\n  got " + text);
}

struct Maker {
  minera::Ocel log;
  void event(const std::string& activity, const std::vector<std::string>& objects, std::vector<minera::OcelAttribute> attributes = {}) {
    const auto id = "e" + std::to_string(log.events.size());
    char time[32];
    std::snprintf(time, sizeof time, "2024-01-%02dT%02d:00:00Z", 1 + static_cast<int>(log.events.size()) / 24, static_cast<int>(log.events.size()) % 24);
    log.events.push_back({id, activity, time, std::move(attributes)});
    for (const auto& object : objects) log.relations.push_back({id, object, ""});
  }
  void object(const std::string& id, const std::string& type, std::vector<minera::OcelAttribute> attributes = {}) {
    log.objects.push_back({id, type, std::move(attributes)});
  }
};

// Twelve orders of two customers; the k-th has 1 + k % 3 items of three suppliers, packed at one of two desks. The first
// has no invoice, and invoices are only linked to their order.
minera::Ocel shop() {
  Maker made;
  made.object("Mia", "customers", {{"region", std::string("North")}, {"status", std::string("new")}, {"note", std::string()}});
  made.object("Tom", "customers", {{"region", std::string("South")}});
  made.object("Ana", "employees", {{"team", std::string("Red")}});
  made.object("Bo", "employees", {{"team", std::string("Blue")}});
  made.object("Cy", "employees", {{"team", std::string("Blue")}});
  made.object("Dee", "employees", {{"team", std::string("Red")}});
  made.object("D1", "desk");
  made.object("D2", "desk");
  int items = 0;
  for (int k = 0; k < 12; ++k) {
    const auto order = "o" + std::to_string(k), customer = std::string(k % 2 ? "Tom" : "Mia");
    made.object(order, "orders", {{"price", std::int64_t{k}}});
    std::vector<std::string> all{order};
    for (int i = 0; i <= k % 3; ++i, ++items) {
      const auto item = "i" + std::to_string(items);
      made.object(item, "items", {{"supplier", std::string(items % 3 == 0 ? "Kessler" : items % 3 == 1 ? "Brandt" : "Orlov")}, {"weight", 1.5 * items}, {"serial", "S" + std::to_string(items)}});
      all.push_back(item);
    }
    auto placed = all;
    placed.push_back(customer);
    made.event("place order", placed);
    auto packed = all;
    packed.push_back(k % 2 ? "Ana" : "Bo");
    packed.push_back(k % 4 ? "D1" : "D2");
    if (k == 0) packed.push_back("Cy");
    made.event("pack", packed);
    made.event("check", {order, k % 2 ? "Dee" : "Cy", k % 3 ? "D1" : "D2"});
    if (k == 0) continue;
    made.object("v" + std::to_string(k), "invoices");
    made.log.o2o.push_back({"v" + std::to_string(k), order, "bills"});
  }
  made.log.object_changes.push_back({"Mia", "customers", "2024-01-02T00:00:00Z", "status", std::string("regular")});
  return made.log;
}

std::string cell(const std::vector<minera::EventAttribute>& cells, const std::string& key) {
  const auto found = std::find_if(cells.begin(), cells.end(), [&](const auto& one) { return one.key == key; });
  return found == cells.end() ? "(none)" : found->value;
}
template <class Attributes>
std::string keys(const Attributes& attributes) {
  std::string text;
  for (const auto& attribute : attributes) text += (text.empty() ? "" : ", ") + attribute.key;
  return text;
}
std::string on_event(const minera::Event& event, const std::string& key) {
  for (const auto& attribute : event.attributes)
    if (attribute.key == key) return attribute.value;
  return "(none)";
}

minera::EventLog opened(const minera::Ocel& log, const std::string& type, bool related = true) {
  minera::OcelFlattenOptions options;
  options.object_type = type;
  options.related_objects = related;
  return minera::flatten_ocel_to_event_log(log, options);
}

}  // namespace

int main() {
  const auto log = shop();
  {
    const auto plain = opened(log, "orders", false);
    same(keys(plain.traces[0].attributes), "ocel:type, price", "without the option a case has its own attributes alone");
    check(plain.traces[0].events[1].resource.empty(), "and nobody is named");
    same(keys(plain.traces[0].events[1].attributes), "ocel:eid", "nor anything else on its events");
  }
  {
    const auto orders = opened(log, "orders");
    check(orders.traces.size() == 12, "a case an order");
    const auto& first = orders.traces[0];
    const auto& third = orders.traces[2];
    same(keys(first.attributes), "ocel:type, price, customers, customers region, number of items, items supplier", "what the first order has to do with the others");
    same(keys(third.attributes), "ocel:type, price, customers, customers region, invoices, number of items, items supplier", "and one with an invoice that is only linked");
    same(cell(first.attributes, "customers"), "Mia", "whose order it is");
    same(cell(first.attributes, "customers region"), "North", "and where they are; what changes (status) is left out");
    same(cell(third.attributes, "number of items"), "3", "how many items it has");
    same(cell(third.attributes, "items supplier"), "Brandt; Kessler; Orlov", "whose they are, each once and in order");
    same(cell(third.attributes, "invoices"), "v2", "the invoice linked to it");
    same(cell(first.attributes, "number of items"), "1", "one item");
    same(first.events[1].resource, "Bo, Cy", "two who packed it");
    same(on_event(first.events[1], "employees team"), "(none)", "and no team where they are of two");
    same(first.events[0].resource, "", "nobody is named where nobody is");
    same(orders.traces[1].events[1].resource, "Ana", "who packed the second");
    same(on_event(orders.traces[1].events[1], "employees team"), "Red", "and their team");
    same(on_event(orders.traces[1].events[1], "desk"), "D1", "where it was packed");
    same(on_event(orders.traces[3].events[2], "desk"), "D2", "and checked");
  }
  {
    const auto items = opened(log, "items");
    same(cell(items.traces[1].attributes, "orders"), "o1", "an item's order");
    same(cell(items.traces[1].attributes, "orders price"), "(none)", "but not a number of the whole order, which would count once for each of its items");
    same(cell(items.traces[1].attributes, "customers"), "Tom", "and who gets it");
    same(cell(items.traces[1].attributes, "number of items"), "(none)", "nothing of its own type");
  }
  {
    const auto customers = opened(log, "customers");
    same(cell(customers.traces[0].attributes, "number of orders"), "(none)", "each order comes by a step of its own: how many there are is how often that was done");
    same(cell(customers.traces[0].attributes, "number of items"), "12", "how many items somebody has got");
  }
  {
    // A name that is taken, and a log whose events say themselves who did them.
    auto named = log;
    for (auto& object : named.objects)
      if (object.type == "orders") object.attributes.push_back({"customers", std::string("yes")});
    named.events[1].attributes.push_back({"org:resource", std::string("Zoe")});
    const auto orders = opened(named, "orders");
    same(cell(orders.traces[0].attributes, "customers"), "yes", "its own attribute stays");
    same(cell(orders.traces[0].attributes, "customers (linked)"), "Mia", "beside it");
    same(on_event(orders.traces[0].events[1], "employees"), "Bo, Cy", "the people as a column where the log has a resource");
    same(on_event(orders.traces[0].events[1], "org:resource"), "Zoe", "which stays");
  }
  {
    minera::OcelFlattenOptions options;
    options.object_type = "orders";
    options.related_objects = true;
    const auto xes = minera::flatten_ocel_to_xes(log, options, "orders");
    check(xes.find("<string key=\"org:resource\" value=\"Ana\"/>") != std::string::npos, "the XES names who did a step");
    check(xes.find("<int key=\"number of items\" value=\"3\"/>") != std::string::npos, "and how many items there are");
  }
  if (failures) std::cerr << failures << " failed\n";
  return failures ? 1 : 0;
}
