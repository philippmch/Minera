// Round PW:
// - A large OCEL 2.0 SQLite file is read with its objects, changes and relations beside its events. It gives the log it
//   gives when the tables are read one after the other, which is how they are read when references are validated.
// - Attributes that change over an object's life stand on the events of its log, on request, and are counted for the
//   overview. pm4py's flattening keeps the first values, which stays the default.

#include "minera/ocel.hpp"
#include "minera/ocel_sqlite.hpp"
#include "minera/ocel_transform.hpp"
#include "../parallel_parts.hpp"

#include <cstdint>
#include <filesystem>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}
void same(const std::string& got, const std::string& expected, const std::string& what) {
  check(got == expected, what + "\n  got      " + got.substr(0, 1500) + "\n  expected " + expected.substr(0, 1500));
}

struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

minera::OcelObjectChange change(const std::string& object, const std::string& type, const std::string& time,
                                const std::string& field, minera::OcelValue value) {
  minera::OcelObjectChange made;
  made.object_id = object;
  made.object_type = type;
  made.timestamp = time;
  made.field = field;
  made.value = std::move(value);
  return made;
}

void beside() {
  using minera::detail::Beside;
  const auto here = std::this_thread::get_id();
  Beside<bool> away(true, [&] { return std::this_thread::get_id() != here; });
  check(away.take(), "beside: on a thread of its own");
  int times = 0;
  Beside<int> later(false, [&] { return ++times; });
  check(times == 0 && later.take() == 1, "not beside: worked out when it is taken");
  Beside<std::unique_ptr<int>> moved(true, [] { return std::make_unique<int>(7); });
  check(*moved.take() == 7, "what cannot be copied is moved out");
  Beside<int> fails(true, []() -> int { throw std::runtime_error("no such table"); });
  std::string said;
  try {
    fails.take();
  } catch (const std::runtime_error& error) {
    said = error.what();
  }
  same(said, "no such table", "its error is thrown where the result is taken");
  { Beside<int> dropped(true, []() -> int { throw std::runtime_error("nobody asks"); }); }
}

#ifdef MINERA_HAS_SQLITE
minera::Ocel large_log(bool zones) {
  constexpr std::size_t kObjects = 6000, kEvents = 40000;
  Lcg random{23};
  const auto time = [&] {
    const auto two = [](std::uint32_t number) { return (number < 10 ? "0" : "") + std::to_string(number); };
    const auto month = random.next(9), day = random.next(28), hour = random.next(24), minute = random.next(3) * 20;
    return "2024-0" + std::to_string(1 + month) + "-" + two(1 + day) + (zones ? "T" : " ") + two(hour) + ":" + two(minute) +
           (zones ? ":00+00:00" : ":00");
  };
  minera::Ocel log;
  const std::string note(120, 'n');
  for (std::size_t i = 0; i < kObjects; ++i) {
    minera::OcelObject object;
    object.id = "o" + std::to_string(i);
    object.type = i % 5 == 0 ? "truck" : "parcel";
    if (random.next(4) != 0) object.attributes.push_back({"weight", static_cast<double>(random.next(900)) / 4});
    if (random.next(4) != 0) object.attributes.push_back({"status", std::string("new")});
    log.objects.push_back(object);
    for (auto count = random.next(4); count > 0; --count) {
      const auto when = time();
      if (random.next(2) == 0) log.object_changes.push_back(change(object.id, object.type, when, "status", "at " + std::to_string(count)));
      else log.object_changes.push_back(change(object.id, object.type, when, "weight", static_cast<double>(random.next(90))));
    }
  }
  for (std::size_t i = 0; i < kEvents; ++i) {
    minera::OcelEvent event;
    event.id = "e" + std::to_string(i);
    event.activity = i % 3 == 0 ? "load" : "scan";
    event.timestamp = time();
    event.attributes.push_back({"note", note + std::to_string(i)});
    if (random.next(3) != 0) event.attributes.push_back({"belt", static_cast<std::int64_t>(random.next(9))});
    log.events.push_back(event);
    // Every object has an event, or the reader leaves it out.
    log.relations.push_back({event.id, "o" + std::to_string(i % kObjects), "of"});
    if (random.next(2) == 0) log.relations.push_back({event.id, "o" + std::to_string(random.next(kObjects)), "with"});
  }
  return log;
}

std::string everything(const minera::Ocel& log) {
  auto text = minera::serialize_ocel_json(log, minera::OcelJsonFormat::kClassic, true);
  for (const auto& row : log.object_changes) text += row.object_id + row.timestamp + row.field;
  for (const auto& row : log.relations) text += row.event_id + row.object_id;
  return text;
}

void large_file() {
  const auto path = std::filesystem::temp_directory_path() / "minera-review-pw.sqlite";
  for (const bool zones : {true, false}) {
    std::filesystem::remove(path);
    minera::export_ocel_sqlite(large_log(zones), path);
    check(std::filesystem::file_size(path) > (std::uintmax_t{8} << 20), "a large file");
    minera::OcelSqliteOptions in_turn;
    in_turn.validate_references = true;
    const auto read = minera::import_ocel_sqlite(path);
    check(read.events.size() == 40000 && read.objects.size() == 6000 && !read.object_changes.empty(), "all of the file");
    check(everything(read) == everything(minera::import_ocel_sqlite(path, in_turn)), "read beside each other as in turn");
  }
  std::filesystem::remove(path);
}
#endif

// Two parcels: p1 is weighed late, changes its status twice (once at the time of a step) and has one place; p2 never
// changes. A truck changes its mileage.
minera::Ocel parcels() {
  minera::Ocel log;
  log.objects = {{"p1", "parcel", {{"status", std::string("new")}, {"size", std::string("L")}}},
                 {"p2", "parcel", {{"status", std::string("new")}}},
                 {"t1", "truck", {{"mileage", std::int64_t{10}}}}};
  const auto event = [&](const std::string& id, const std::string& activity, const std::string& hour, std::vector<std::string> objects) {
    minera::OcelEvent made;
    made.id = id;
    made.activity = activity;
    made.timestamp = "2024-01-01T" + hour + ":00:00Z";
    if (id == "e3") made.attributes.push_back({"mileage", std::string("read")});
    log.events.push_back(made);
    for (const auto& object : objects) log.relations.push_back({id, object, "o"});
  };
  event("e1", "announce", "08", {"p1", "p2"});
  event("e2", "sort", "10", {"p1"});
  event("e3", "deliver", "12", {"p1", "p2", "t1"});
  event("e4", "return", "14", {"t1"});
  const auto at = [](const std::string& hour) { return "2024-01-01T" + hour + ":00:00Z"; };
  log.object_changes = {change("p1", "parcel", at("12"), "status", std::string("delivered")),
                        change("p1", "parcel", at("09"), "status", std::string("sorted")),
                        change("p1", "parcel", at("09"), "weight", 2.5),
                        change("p1", "parcel", at("11"), "size", std::string("L")),
                        change("t1", "truck", at("13"), "mileage", 25.0)};
  return log;
}

std::string cases(const minera::Ocel& log, const std::string& type, bool over_time) {
  minera::OcelFlattenOptions options;
  options.object_type = type;
  options.values_over_time = over_time;
  std::string text;
  const auto xes = minera::flatten_ocel_to_xes(log, options, "review pw");
  // Case attributes as "key=value", those of events in brackets, without what every flattened log has.
  for (std::size_t at = 0; (at = xes.find('<', at)) != std::string::npos; ++at) {
    const auto tag = xes.substr(at, xes.find('>', at) - at);
    if (tag == "<trace") text += text.empty() ? "" : " | ";
    if (tag == "<event") text += "[";
    if (tag == "</event") text += "]";
    const auto quoted = [&](const std::string& name) {
      const auto from = tag.find(name + "=\"");
      if (from == std::string::npos) return std::string();
      const auto start = from + name.size() + 2;
      return tag.substr(start, tag.find('"', start) - start);
    };
    const auto key = quoted("key");
    for (const char* wanted : {"status", "size", "weight", "mileage", "truck mileage"})
      if (key == wanted && !quoted("value").empty()) text += key + "=" + quoted("value") + ";";
  }
  return text;
}

void changing() {
  const auto log = parcels();
  same(cases(log, "parcel", false), "status=new;size=L;[][][mileage=read;] | status=new;[][mileage=read;]", "first values by default");
  same(cases(log, "parcel", true),
       "size=L;weight=2.5;[status=new;][status=sorted;][mileage=read;status=delivered;] | [status=new;][mileage=read;status=new;]",
       "each step with the value by then, what is set once on the case");
  same(cases(log, "truck", true), "[mileage=read;truck mileage=10;][truck mileage=25;]", "beside an event attribute of that name");
  same(minera::changing_values_json(log),
       R"([{"object_type":"parcel","attribute":"status","objects":2,"changed":1,"changes":2,"last_values":[["delivered",1],["new",1]],"different_last_values":2},)"
       R"({"object_type":"truck","attribute":"mileage","objects":1,"changed":1,"changes":1,"last_values":[["25",1]],"different_last_values":1}])",
       "what changes, counted");
  auto still = log;
  still.object_changes.clear();
  same(minera::changing_values_json(still), "[]", "nothing changes");
  for (const char* type : {"parcel", "truck"}) same(cases(still, type, true), cases(still, type, false), "without changes both are one");
}

}  // namespace

int main() {
  beside();
#ifdef MINERA_HAS_SQLITE
  large_file();
#endif
  changing();
  if (failures == 0) std::cout << "review pw: ok\n";
  return failures == 0 ? 0 : 1;
}
