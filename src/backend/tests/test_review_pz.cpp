// Round PZ: why some objects of an object-centric log stay longer at a value than others, and what comes then.
// - Every way to part them is there: their own attributes, the objects they are with, what those are like.
// - A workshop that takes longer and a technician whose repairs come back are told; one lorry with many parcels is not.

#include "minera/ocel.hpp"
#include "minera/ocel_value_history.hpp"

#include <cstdio>
#include <iostream>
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

// 240 repairs, one an hour. Workshop W1 (every third) repairs for 300 minutes and more, the others for 60 and more. What
// technician T0 (every fourth) has repaired comes back once in two of three cases, what the others have in one of twenty.
minera::Ocel repairs() {
  Maker made;
  for (int i = 0; i < 3; ++i) made.object("W" + std::to_string(i), "workshop", {{"country", std::string(i == 1 ? "AT" : "DE")}});
  for (int i = 0; i < 4; ++i) made.object("T" + std::to_string(i), "technician", {{"name", "Name " + std::to_string(i)}});
  for (int i = 0; i < 240; ++i) {
    const auto id = "R" + std::to_string(i), shop = "W" + std::to_string(i % 3), by = "T" + std::to_string(i / 3 % 4);
    made.object(id, "repair", {{"status", std::string("open")}, {"weight", std::int64_t{i * 7 % 101}}});
    auto now = i * 60;
    made.event("Register", now, {id, shop}), now += 30 + i * 13 % 40;
    const bool back = i / 3 % 4 == 0 ? i % 12 != 2 : i % 20 == 5;
    for (int turn = 0; turn <= (back ? 1 : 0); ++turn) {
      made.event("Repair", now, {id, shop, by}), made.status(id, "in repair", now);
      now += (i % 3 == 1 ? 300 : 60) + i * 17 % 50;
      made.event("Test", now, {id, shop, by}), made.status(id, "testing", now);
      now += 10 + i * 11 % 30;
    }
    made.event("Close", now, {id}), made.status(id, "closed", now);
  }
  return made.log;
}

std::string reasons(const minera::Ocel& log, const std::string& type = "repair", const std::string& attribute = "status") {
  minera::OcelValueHistoryOptions options;
  options.object_type = type;
  options.attribute = attribute;
  return minera::ocel_value_reasons_json(log, options);
}

void told() {
  const auto answer = reasons(repairs());
  has(answer, R"({"value":"open","times":240,"left":240,"begins":[["Register",240]],"next":[["in repair",240]]})", "what a value begins with and gives way to");
  has(answer, R"("next":[["closed",240],["in repair",)", "two ways on, the usual one first");
  // Numbers in bands, a type's objects, an attribute of another type; a name for each technician is the technician again.
  has(answer, R"({"type":null,"attribute":"weight","different":0,"groups":[{"from":null,"below":)", "the repairs' weight in bands");
  has(answer, R"({"type":"technician","attribute":null,"different":4,)", "the technicians");
  has(answer, R"({"type":"workshop","attribute":"country","different":2,"groups":[{"name":"DE","objects":160,)", "the workshops' country");
  check(answer.find(R"("attribute":"name")") == std::string::npos, "no names of technicians");
  // The technician told of stands first, with the share of the repairs that come back.
  has(answer, R"("turns":[["testing","in repair"]])", "what comes back has a column");
  has(answer, R"({"type":"technician","attribute":null,"different":4,"groups":[{"name":"T0",)", "the technician first");
  has(answer, R"("shares":[0.4]})", "40 of T0's 100 tests");
  const auto findings = answer.substr(answer.find(R"("findings":)"));
  has(findings, R"({"value":"in repair","dimension":)", "a finding about the repair");
  has(findings, R"("name":"W1","count":)", "the slow workshop");
  has(findings, R"({"value":"testing","next":"in repair","dimension":)", "a finding about what comes back");
  has(findings, R"("name":"T0","count":)", "the technician");
  // The country is the workshop once more, and the weight says nothing.
  check(findings.find("AT") == std::string::npos && findings.find(R"("from":)") == std::string::npos, "nothing else: " + findings);
}

// What is told of a number from a limit on has a row that begins there, though the bands stand two and two.
void limits() {
  Maker made;
  for (int i = 0; i < 400; ++i) {
    const auto id = "R" + std::to_string(i);
    const int weight = i * 37 % 100;
    made.object(id, "repair", {{"status", std::string("open")}, {"weight", std::int64_t{weight}}});
    made.event("Register", i * 60, {id});
    const auto now = i * 60 + (weight >= 70 ? 400 : 50) + i * 13 % 40;
    made.event("Close", now, {id}), made.status(id, "closed", now);
  }
  const auto answer = reasons(made.log);
  has(answer, R"({"value":"open","dimension":0,"from":70,"count":120,"others":280,)", "the heavy ones stay");
  has(answer, R"({"from":60,"below":70,"objects":40,)", "the row before it ends there");
  has(answer, R"({"from":70,"below":80,"objects":40,)", "a row begins with it");
}

// Four lorries carry 40 parcels each, one of them is slow once: that is one observation, not 40.
void batches() {
  Maker made;
  for (int lorry = 0; lorry < 4; ++lorry) made.object("L" + std::to_string(lorry), "lorry", {});
  for (int lorry = 0; lorry < 4; ++lorry) {
    std::vector<std::string> on{"L" + std::to_string(lorry)};
    for (int i = 0; i < 40; ++i) {
      on.push_back("P" + std::to_string(lorry * 40 + i));
      made.object(on.back(), "repair", {{"status", std::string("loaded")}});
    }
    made.event("Load", lorry * 100, on);
    const auto there = lorry * 100 + (lorry == 2 ? 900 : 100);
    made.event("Unload", there, on);
    for (std::size_t i = 1; i < on.size(); ++i) made.status(on[i], "unloaded", there);
  }
  const auto answer = reasons(made.log);
  has(answer, R"({"name":"L2","objects":40,"stays":[[40,54000],null],"shares":[]})", "the lorry's row");
  has(answer, R"("findings":[]})", "one slow trip is no finding");
}

void others() {
  auto log = repairs();
  has(reasons(log, "repair", "weight"), R"("values":[],"turns":[],"dimensions":[],"findings":[]})", "numbers have no reasons");
  try {
    (void)reasons(log, "repair", "colour");
    check(false, "an attribute the type does not have");
  } catch (const std::invalid_argument&) {
  }
  log.events.clear(), log.relations.clear(), log.object_changes.clear();
  has(reasons(log), R"("findings":[]})", "a log without events");
}

}  // namespace

int main() {
  told();
  limits();
  batches();
  others();
  if (failures == 0) std::cout << "review PZ: all checks passed\n";
  return failures == 0 ? 0 : 1;
}
