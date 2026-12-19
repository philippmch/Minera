// Round LN: splitting an object-centric log around each object of a type.
//
// - The parts around each object (ancestors and descendants) rebuilt the
//   reverse of the "started before" graph once for every object of the type
//   and walked every object even when only a few parts were asked for: five
//   parts around the orders of the order simulation (22,000 events, 11,000
//   objects) took 29 s, two around its items 272 s. The reverse edges are
//   now built once and only the parts returned are walked. The parts and
//   their counts stay as they were: a capped split returns the first parts
//   of the uncapped one, and every object of the type stays a candidate.

#include "minera/ocel.hpp"
#include "minera/ocel_transform.hpp"

#include <algorithm>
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

std::string at(int minute) {
  const auto hours = minute / 60, minutes = minute % 60;
  return "2026-01-01T" + std::string(hours < 10 ? "0" : "") + std::to_string(hours) + ":" +
         (minutes < 10 ? "0" : "") + std::to_string(minutes) + ":00Z";
}

// Orders, each with two items and one package shared by neighbouring orders,
// so the parts overlap and reach back and forward in time.
minera::Ocel orders(int count) {
  minera::Ocel log;
  int minute = 0;
  for (int o = 0; o < count; ++o) {
    const auto order = "o" + std::to_string(o);
    const auto package = "p" + std::to_string(o / 3);
    log.objects.push_back({order, "order", {}});
    if (o % 3 == 0) log.objects.push_back({package, "package", {}});
    const auto create = "create-" + order;
    log.events.push_back({create, "Create order", at(minute++), {}});
    log.relations.push_back({create, order, ""});
    for (int i = 0; i < 2; ++i) {
      const auto item = order + "-i" + std::to_string(i);
      log.objects.push_back({item, "item", {}});
      const auto pick = "pick-" + item;
      log.events.push_back({pick, "Pick item", at(minute++), {}});
      log.relations.push_back({pick, order, ""});
      log.relations.push_back({pick, item, ""});
      const auto pack = "pack-" + item;
      log.events.push_back({pack, "Pack item", at(minute++), {}});
      log.relations.push_back({pack, item, ""});
      log.relations.push_back({pack, package, ""});
    }
  }
  return log;
}

std::vector<std::string> parts(const minera::OcelSplitResult& result) {
  std::vector<std::string> out;
  for (std::size_t k = 0; k < result.logs.size(); ++k)
    out.push_back(result.central_objects.at(k) + ":" +
                  minera::serialize_ocel_json(result.logs[k], minera::OcelJsonFormat::kClassic, false));
  return out;
}

void capped_split_returns_the_first_parts() {
  const auto log = orders(90);
  for (const std::string type : {"order", "item", "package"}) {
    minera::OcelSplitOptions options;
    options.variant = minera::OcelSplitVariant::kAncestorsDescendants;
    options.object_type = type;
    const auto all = minera::split_ocel(log, options);
    std::size_t typed = 0;
    for (const auto& object : log.objects) typed += object.type == type;
    check(all.candidate_count == typed && all.logs.size() == typed && !all.truncated,
          type + ": every object of the type is a part (" + std::to_string(all.logs.size()) + ")");
    const auto every = parts(all);
    for (const std::size_t cap : {std::size_t{1}, std::size_t{5}, typed}) {
      options.max_objects = cap;
      const auto capped = minera::split_ocel(log, options);
      check(capped.candidate_count == typed, type + ": a capped split counts every candidate");
      check(capped.truncated == (cap < typed), type + ": truncated only when capped below the candidates");
      const auto some = parts(capped);
      check(some.size() == std::min(cap, typed) &&
                std::equal(some.begin(), some.end(), every.begin()),
            type + ": the first " + std::to_string(cap) + " parts are the uncapped split's");
    }
  }
  // A part holds what started before its object and what started after it.
  minera::OcelSplitOptions options;
  options.variant = minera::OcelSplitVariant::kAncestorsDescendants;
  options.object_type = "item";
  options.max_objects = 1;
  const auto first = minera::split_ocel(log, options);
  bool has_order = false, has_package = false;
  for (const auto& object : first.logs.at(0).objects) {
    has_order = has_order || object.id == "o0";
    has_package = has_package || object.id == "p0";
  }
  check(first.central_objects.at(0) == "o0-i0" && has_order && has_package,
        "the first item's part reaches its order and its package");
}

}  // namespace

int main() {
  capped_split_returns_the_first_parts();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LN: all checks passed\n";
  return 0;
}
