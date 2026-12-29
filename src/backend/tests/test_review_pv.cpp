// Round PV: large OCEL 2.0 JSON files are read right from their text, event by
// event and object by object, without a tree of each. Whatever is written
// another way than most programs write it is still read from its tree.
//
// Each file is read as it is and with one key more in every entry, which has
// each of them read from its tree; both must give the same log, or refuse the
// file with the same words.

#include "minera/ocel.hpp"
#include "../ocel_settled.hpp"

#include <cstdint>
#include <exception>
#include <functional>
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

struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::string two(std::size_t number) { return (number < 10 ? "0" : "") + std::to_string(number); }
std::string time_of(std::size_t minute) {
  return "2024-" + two(1 + minute / 40320 % 12) + "-" + two(1 + minute / 1440 % 28) + "T" + two(minute / 60 % 24) + ":" +
         two(minute % 60) + ":00Z";
}

using Change = std::function<std::string(std::size_t, std::string)>;  // an entry's text, given its place and its own

// Objects and events of about 500 bytes each, 9 MB of either.
std::string file(bool more, const Change& change_event, const Change& change_object) {
  constexpr std::size_t kCount = 18000;
  Lcg random{11};
  const std::string note(330, 'n');
  const std::vector<std::string> qualifiers = {"\"has\"", "\"\"", "\"caf\\u00e9\"", "\"part \\\"of\\\"\""};
  const auto links = [&](std::size_t most) {
    std::string list;
    for (auto count = random.next(static_cast<std::uint32_t>(most) + 1); count > 0; --count) {
      const auto object = random.next(200) == 0 ? std::string("nobody") : "o" + std::to_string(random.next(kCount));
      list += (list.empty() ? "" : ", ") + ("{\"objectId\": \"" + object + "\", \"qualifier\": " +
                                             qualifiers[random.next(static_cast<std::uint32_t>(qualifiers.size()))] + "}");
    }
    return "[" + list + "]";
  };
  const std::string key = more ? ",\"note\":null}" : "}";
  std::string objects, events;
  for (std::size_t i = 0; i < kCount; ++i) {
    const auto n = std::to_string(i);
    std::string attributes = "{\"name\":\"note\",\"time\":\"1970-01-01T00:00:00Z\",\"value\":\"" + note + "\"}";
    // Prices that change, one name between the other's values.
    for (auto count = random.next(4); count > 0; --count) {
      attributes += ",{\"name\":\"price\",\"time\":\"" + time_of(i + count) + "\",\"value\":" + std::to_string(random.next(90)) + ".5}";
      if (random.next(2) == 0)
        attributes += ",{\"value\":" + std::to_string(random.next(9)) + ",\"name\":\"rank\",\"time\":\"" + time_of(i) + "\"}";
    }
    auto object = "{\"id\":\"o" + n + "\",\"type\":\"" + (i % 3 == 0 ? "order" : "item \\u00fc") + "\",\"attributes\":[" + attributes +
                  "],\"relationships\":" + links(2) + key;
    if (change_object) object = change_object(i, std::move(object));
    objects += (i == 0 ? "" : ",\n") + object;
    auto event = "{\"id\":\"e" + n + "\",\"type\":\"" + (i % 5 == 0 ? "pick \\\\ pack" : "send") + "\",\"time\":\"" +
                 time_of(random.next(200000)) + "\",\"attributes\":[{\"name\":\"note\",\"value\":\"" + note +
                 "\"},{\"name\":\"n\",\"value\":" + (random.next(9) == 0 ? "null" : std::to_string(i)) + "}],\"relationships\":" +
                 links(3) + key;
    if (change_event) event = change_event(i, std::move(event));
    events += (i == 0 ? "" : ",") + event;
  }
  const std::string types =
      "{\"objectTypes\":[{\"name\":\"order\",\"attributes\":[{\"name\":\"price\",\"type\":\"float\"},{\"name\":\"rank\",\"type\":"
      "\"integer\"}]}],\"eventTypes\":[{\"name\":\"send\",\"attributes\":[{\"name\":\"n\",\"type\":\"integer\"}]}],";
  return types + "\"objects\":[" + objects + "],\"events\":[" + events + "]}";
}

// What a file reads as, in both forms and as it is kept by the server; or what refuses it.
std::string read(const std::string& json) {
  try {
    const auto log = minera::parse_ocel_json(json);
    const auto classic = minera::serialize_ocel_json(log);
    check(minera::serialize_ocel_json(minera::detail::parse_ocel_json_to_keep(json, {}, false)) == classic,
          "a log read to be kept is the same log");
    return classic + minera::serialize_ocel_json(log, minera::OcelJsonFormat::kStandard);
  } catch (const std::exception& error) {
    return std::string("refused: ") + error.what();
  }
}

void same(const std::string& what, bool refused, const Change& event, const Change& object) {
  const auto text = read(file(false, event, object)), tree = read(file(true, event, object));
  check(text == tree, what + (text.size() + tree.size() < 2000 ? ": " + text + " / " + tree : ""));
  check(text.starts_with("refused: ") == refused, what + (refused ? " is refused" : " is read"));
}

std::string replaced(std::string text, const std::string& from, const std::string& to) {
  const auto at = text.find(from);
  return at == std::string::npos ? text : text.replace(at, from.size(), to);
}

}  // namespace

int main() {
  check(file(false, {}, {}).size() > (std::size_t{17} << 20), "both lists are large enough to be read in parts");
  same("a plain file", false, {}, {});
  same("ids listed twice, keys in another order, empty names and typed values", false,
       [](std::size_t i, std::string event) {
         if (i == 9001) return replaced(event, "\"e9001\"", "\"e12\"");
         if (i == 9002) return replaced(event, "\"send\"", "\"\"");
         if (i == 14003) return std::string("{\"relationships\":[{\"qualifier\":\"q\",\"objectId\":\"o1\"}],\"time\":\"2024-01-01T00:00:00Z\","
                                            "\"type\":\"send\",\"attributes\":[],\"id\":\"last\"}");
         return event;
       },
       [](std::size_t i, std::string object) {
         if (i == 7000) return replaced(object, "\"o7000\"", "\"o3\"");
         if (i == 7001) return replaced(object, "\"o7001\"", "\"\"");
         return object;
       });
  same("qualifiers that are numbers and missing", false,
       [](std::size_t i, std::string event) {
         return replaced(event, "\"qualifier\": \"has\"", i % 2 == 0 ? "\"qualifier\": null" : "\"qualifier\": 7");
       },
       {});
  same("an event without a time", true, [](std::size_t i, std::string event) { return i == 9000 ? replaced(event, "\"time\"", "\"when\"") : event; }, {});
  same("a value that is a list", true, [](std::size_t i, std::string event) { return i == 9000 ? replaced(event, "\"value\":\"", "\"value\":[],\"x\":\"") : event; }, {});
  same("an object whose id is a number", true, {}, [](std::size_t i, std::string object) { return i == 9000 ? replaced(object, "\"o9000\"", "9000") : object; });
  if (failures == 0) std::cout << "review pv: ok\n";
  return failures == 0 ? 0 : 1;
}
