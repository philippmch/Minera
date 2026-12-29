// Round QB: a log of some objects of another log, where the steps that end them there and its end are handed over. Repairs
// that all wait for their part end with the same step, and by themselves none of them would be waiting.

#include "minera/ocel.hpp"
#include "minera/ocel_value_history.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <optional>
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

// 60 repairs, one an hour, wait for their part; one in four never gets it. The last of the others is closed on day 9.
minera::Ocel repairs() {
  Maker made;
  for (int i = 0; i < 60; ++i) {
    const auto id = "R" + std::to_string(i);
    made.object(id, "repair", {{"status", std::string("open")}, {"brand", std::string(i % 8 == 1 ? "Norda" : "Velo")}});
    made.event("Register", i * 60, {id});
    made.event("Order part", i * 60 + 10, {id}), made.status(id, "waiting", i * 60 + 10);
    if (i % 4 == 1) continue;
    made.event("Close", 7 * 1440 + i * 48, {id}), made.status(id, "closed", 7 * 1440 + i * 48);
  }
  return made.log;
}

minera::OcelValueHistoryOptions asked(std::optional<minera::OcelWholeLog> whole = std::nullopt) {
  minera::OcelValueHistoryOptions options;
  options.object_type = "repair", options.attribute = "status", options.whole = std::move(whole);
  return options;
}

minera::Ocel stuck(const minera::Ocel& log) {
  std::vector<char> kept(log.objects.size());
  for (std::size_t row = 0; row < kept.size(); ++row) kept[row] = row % 4 == 1;
  return minera::ocel_log_of_objects(log, "repair", kept);
}

void waiting() {
  const auto log = repairs();
  const auto all = minera::ocel_value_history_json(log, asked());
  has(all, R"("objects":60,"in_progress":15,)", "one in four is not over");
  has(all, R"("ended_by":["Close"])", "with this step");
  const auto part = stuck(log);
  has(minera::ocel_value_history_json(part, asked()), R"("objects":15,"in_progress":0,)", "by themselves they all look over");

  const minera::OcelWholeLog whole{{"Close"}, 1'704'067'200'000'000 + (7 * 1440 + 59 * 48) * std::int64_t{60'000'000}};
  const auto told = minera::ocel_value_history_json(part, asked(whole));
  has(told, R"("objects":15,"in_progress":15,)", "all of them are waiting");
  const auto end = [](const std::string& answer) { return answer.substr(answer.find("\"end_ms\""), 24); };
  check(end(told) == end(all), "until the log they were taken from ends: " + end(told) + " and " + end(all));
  // What has nothing to end it here is not named.
  has(told, R"("ended_by":[])", "none ended");
  // An end before the last event is none.
  has(minera::ocel_value_history_json(part, asked(minera::OcelWholeLog{{"Close"}, 0})), end(minera::ocel_value_history_json(part, asked())), "the log's own end");
}

// The objects still at a value, asked for in the log of the stuck ones once more.
void opened_again() {
  const auto part = stuck(repairs());
  minera::OcelValueGroup group;
  group.object_type = "repair", group.attribute = "status", group.value = "open", group.by_attribute = "brand", group.name = "Norda";
  const auto count = [&] {
    const auto kept = minera::ocel_objects_of_value_group(part, group);
    return std::count(kept.begin(), kept.end(), 1);
  };
  check(count() == 8, "those of the brand went on from the first value");
  group.whole = minera::OcelWholeLog{{"Close"}, std::nullopt};
  check(count() == 8, "with the steps that end them too");
}

}  // namespace

int main() {
  waiting();
  opened_again();
  if (failures == 0) std::cout << "review QB: all checks passed\n";
  return failures == 0 ? 0 : 1;
}
