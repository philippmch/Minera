// Round QA: the objects a difference between values speaks of, and those that never leave a value.
// - A workshop whose repairs never get their part is told; one that only opened last week is not.
// - The objects of a group: by its name, from a number on, with what came next, or those still there.

#include "minera/ocel.hpp"
#include "minera/ocel_value_history.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}
void has(const std::string& text, const std::string& part, const std::string& what) {
  check(text.find(part) != std::string::npos, what + "\n  expected " + part + "\n  in " + text);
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
  void object(const std::string& id, const std::string& type, std::vector<minera::OcelAttribute> attributes) {
    log.objects.push_back({id, type, std::move(attributes)});
  }
  void event(const std::string& activity, int minutes, const std::vector<std::string>& objects) {
    const auto id = "e" + std::to_string(log.events.size());
    log.events.push_back({id, activity, at(minutes), {}});
    for (const auto& object : objects) log.relations.push_back({id, object, ""});
  }
  void status(const std::string& id, const std::string& value, int minutes) {
    minera::OcelObjectChange made;
    made.object_id = id, made.object_type = "repair", made.timestamp = at(minutes), made.field = "status", made.value = value;
    log.object_changes.push_back(std::move(made));
  }
};

// 600 repairs, one an hour, wait 60 to 1059 minutes for their part, then are closed or, one in five, sent back. In workshop
// W1 one in four never gets it. Workshop W9 opened for the last 40 repairs only.
constexpr int kRepairs = 600;
bool stuck(int i) { return i % 3 == 1 && i / 3 % 4 == 0; }
bool back(int i) { return i % 5 == 2; }
std::string shop(int i, bool opened) { return "W" + std::to_string(opened && i >= kRepairs - 40 ? 9 : i % 3); }
int weight(int i) { return i * 7 % 13 * 10; }

minera::Ocel repairs(bool never, bool opened) {
  Maker made;
  for (const int i : {0, 1, 2, 9})
    if (i != 9 || opened) made.object("W" + std::to_string(i), "workshop", {});
  for (int i = 0; i < kRepairs; ++i) {
    const auto id = "R" + std::to_string(i);
    made.object(id, "repair", {{"status", std::string("open")}, {"weight", std::int64_t{weight(i)}}});
    made.event("Register", i * 60, {id, shop(i, opened)});
    const auto waits = i * 60 + 10, gets = waits + 60 + i * 377 % 1000;
    made.event("Order part", waits, {id}), made.status(id, "waiting", waits);
    if ((never && stuck(i)) || gets > kRepairs * 60) continue;
    made.event("Close", gets, {id}), made.status(id, back(i) ? "sent back" : "closed", gets);
  }
  return made.log;
}

std::string findings(const minera::Ocel& log) {
  minera::OcelValueHistoryOptions options;
  options.object_type = "repair", options.attribute = "status";
  const auto answer = minera::ocel_value_reasons_json(log, options);
  return answer.substr(answer.find(R"("findings":)"));
}

void never_left() {
  const auto told = findings(repairs(true, false));
  has(told, R"("findings":[{"value":"waiting","still_s":)", "what never came is told first");
  has(told, R"("name":"W1","count":)", "of the workshop");
  check(told.find("W0") == std::string::npos && told.find("W2") == std::string::npos, "of no other: " + told);
  check(findings(repairs(false, false)).find("still_s") == std::string::npos, "nothing where all get their part");
  check(findings(repairs(false, true)).find("still_s") == std::string::npos, "a workshop that has just opened is not one that never closes");
}

minera::OcelValueGroup group() {
  minera::OcelValueGroup asked;
  asked.object_type = "repair", asked.attribute = "status", asked.value = "waiting", asked.by_type = "workshop", asked.name = "W1";
  return asked;
}

std::set<std::string> kept_of(const minera::Ocel& log, const minera::OcelValueGroup& asked) {
  const auto kept = minera::ocel_objects_of_value_group(log, asked);
  std::set<std::string> ids;
  for (std::size_t row = 0; row < kept.size(); ++row)
    if (kept[row]) ids.insert(log.objects[row].id);
  return ids;
}

template <class Wanted>
std::set<std::string> repairs_that(const Wanted& wanted) {
  std::set<std::string> ids;
  for (int i = 0; i < kRepairs; ++i)
    if (wanted(i)) ids.insert("R" + std::to_string(i));
  return ids;
}

void groups() {
  const auto log = repairs(true, false);
  const auto left = [](int i) { return !stuck(i) && i * 60 + 70 + i * 377 % 1000 <= kRepairs * 60; };
  check(kept_of(log, group()) == repairs_that([&](int i) { return i % 3 == 1 && left(i); }), "those that waited in W1 and went on");
  auto next = group();
  next.next = "sent back";
  check(kept_of(log, next) == repairs_that([&](int i) { return i % 3 == 1 && left(i) && back(i); }), "those that were sent back from there");
  auto still = group();
  still.still = true;
  const auto waiting = kept_of(log, still);
  // The longest that ended took 1,059 minutes: what has waited for a day is there, what came an hour ago is not.
  const auto sure = repairs_that([](int i) { return stuck(i) && i < kRepairs - 24; });
  check(std::includes(waiting.begin(), waiting.end(), sure.begin(), sure.end()), "those that wait still");
  const auto all = repairs_that([](int i) { return i % 3 == 1 && i < kRepairs - 12; });
  check(std::includes(all.begin(), all.end(), waiting.begin(), waiting.end()), "of W1 alone, and not the latest");
  minera::OcelValueGroup heavy;
  heavy.object_type = "repair", heavy.attribute = "status", heavy.value = "waiting", heavy.by_attribute = "weight", heavy.from = 60;
  check(kept_of(log, heavy) == repairs_that([&](int i) { return weight(i) >= 60 && left(i); }), "from a number on");
  heavy.below = 90;
  check(kept_of(log, heavy) == repairs_that([&](int i) { return weight(i) >= 60 && weight(i) < 90 && left(i); }), "between two numbers");

  // The log of them: their events, and the objects of the other types in these.
  const auto part = minera::ocel_log_of_objects(log, "repair", minera::ocel_objects_of_value_group(log, next));
  const auto ids = kept_of(log, next);
  std::size_t repairs = 0, others = 0;
  for (const auto& object : part.objects) object.type == "repair" ? repairs += ids.contains(object.id) : others += object.id == "W1";
  check(repairs == ids.size() && others == 1 && part.objects.size() == repairs + 1, "the repairs and their workshop");
  check(part.events.size() == 3 * ids.size(), "three events each");
}

void refused() {
  const auto log = repairs(true, false);
  const auto refuses = [&](const char* what, const auto& change) {
    auto asked = group();
    change(asked);
    try {
      (void)minera::ocel_objects_of_value_group(log, asked);
      check(false, what);
    } catch (const std::invalid_argument&) {
    }
  };
  refuses("a workshop the log does not have", [](auto& asked) { asked.name = "W7"; });
  refuses("a value the log does not have", [](auto& asked) { asked.value = "lost"; });
  refuses("a next value the log does not have", [](auto& asked) { asked.next = "lost"; });
  refuses("a type the log does not have", [](auto& asked) { asked.by_type = "lorry"; });
  refuses("an attribute workshops do not have", [](auto& asked) { asked.by_attribute = "country"; });
  refuses("a limit between two bands", [](auto& asked) { asked.by_type.clear(), asked.by_attribute = "weight", asked.name.reset(), asked.from = 64; });
  refuses("a name among numbers", [](auto& asked) { asked.by_type.clear(), asked.by_attribute = "weight"; });
}

}  // namespace

int main() {
  never_left();
  groups();
  refused();
  if (failures == 0) std::cout << "review QA: all checks passed\n";
  return failures == 0 ? 0 : 1;
}
