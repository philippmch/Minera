#include "minera/ocel_value_history.hpp"

#include "case_columns.hpp"
#include "ocel_value_spans.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

// Round PZ: whose objects stay longer at a value, whose go on to another one. Everything an object has or is with when a
// value begins is held against the others: its own attributes, the objects of other types in its events, their attributes.
namespace minera {
namespace {

using namespace ocel_spans;

constexpr std::size_t kMostGroups = 1000, kMostDimensions = 40, kLeastSpans = 20, kLeastTimes = 15;
constexpr double kSure = 4.5;  // standard deviations: thousands of groups are looked at
constexpr std::size_t kBands = 10;
// Longer than this share of the times a value ever lasted is long. Of a workshop that opened last month the slowest are all
// still there: no more than two in a hundred of them may be told of as if they never went on.
constexpr double kLong = 0.98;

// One way to part the objects: by an attribute, by the depot they are at, by an attribute of their customer.
struct Dimension {
  std::string type;       // of the other objects; empty for the objects' own attributes
  std::string attribute;  // empty for the other objects themselves
  std::vector<std::string> names;  // by group; empty where the groups are bands of a number
  std::vector<double> cuts;        // where the bands begin, but the first
  std::vector<std::uint32_t> group;  // by span; or, where `start` is not empty, start[span] to start[span + 1] of it
  std::vector<std::uint32_t> start;

  std::size_t groups() const { return names.empty() ? cuts.size() + 1 : names.size(); }
  template <class Seen>
  void each(std::size_t span, const Seen& seen) const {
    if (start.empty()) {
      if (group[span] != kNoValue) seen(group[span]);
      return;
    }
    for (auto i = start[span]; i < start[span + 1]; ++i) seen(group[i]);
  }
};

// The values of an attribute as groups: each its own, or bands of a number with many values.
struct Grouping {
  std::vector<std::string> names;
  std::vector<double> cuts;
  std::vector<std::uint32_t> group;  // by place in the given values
};

double rounded(double value) {
  if (value == 0 || !std::isfinite(value)) return value;
  const auto unit = std::pow(10.0, std::floor(std::log10(std::abs(value))) - 1);
  // 0.1 * 3 is not 0.3: divide by whole numbers.
  return unit >= 1 ? std::round(value / unit) * unit : std::round(value * std::round(1 / unit)) / std::round(1 / unit);
}

std::optional<Grouping> grouped(const std::vector<const OcelValue*>& values) {
  Grouping result;
  result.group.assign(values.size(), kNoValue);
  ValueNames names;
  bool numbers = true, many = false;
  std::vector<double> amounts;
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (values[i] == nullptr || !ocel_values::present(*values[i])) continue;
    double held;
    if (const auto* number = real_of(*values[i], held); number != nullptr && std::isfinite(*number)) amounts.push_back(*number);
    else numbers = false;
    if (!many) {
      result.group[i] = names.of(*values[i]);
      many = names.size() > kMostGroups;
    }
    if (many && !numbers) return std::nullopt;
  }
  if (names.size() < 2) return std::nullopt;
  if (!numbers || names.size() <= 12) {
    for (std::uint32_t i = 0; i < names.size(); ++i) result.names.emplace_back(names.name(i));
    return result;
  }
  std::sort(amounts.begin(), amounts.end());
  for (std::size_t band = 1; band < kBands; ++band) {
    const auto cut = rounded(amounts[amounts.size() * band / kBands]);
    if (cut > amounts.front() && cut <= amounts.back() && (result.cuts.empty() || cut > result.cuts.back())) result.cuts.push_back(cut);
  }
  if (result.cuts.empty()) return std::nullopt;
  for (std::size_t i = 0; i < values.size(); ++i) {
    double held;
    const auto* number = values[i] != nullptr && ocel_values::present(*values[i]) ? real_of(*values[i], held) : nullptr;
    result.group[i] = number == nullptr || !std::isfinite(*number) ? kNoValue
        : static_cast<std::uint32_t>(std::upper_bound(result.cuts.begin(), result.cuts.end(), *number) - result.cuts.begin());
  }
  return result;
}

const OcelValue* first_value(const OcelObject& object, std::string_view attribute) {
  for (const auto& known : object.attributes)
    if (known.key == attribute) return &known.value;
  return nullptr;
}

std::vector<std::string> attributes_of(const Ocel& log, const std::vector<std::uint32_t>& rows) {
  std::vector<std::string> names;
  for (const auto row : rows)
    for (const auto& attribute : log.objects[row].attributes)
      if (std::find(names.begin(), names.end(), attribute.key) == names.end() && names.size() < 200) names.push_back(attribute.key);
  return names;
}

// What a span began with: the step, and the objects of the other types it is with by then.
struct Surroundings {
  std::vector<std::string> types;                    // the other types
  std::vector<std::vector<std::uint32_t>> rows;      // by type: the objects' rows
  std::vector<std::uint32_t> began;                  // by span: the row of the event at its first moment
  std::vector<std::uint32_t> with;                   // by span and type: the row of the event that names them
  std::vector<std::uint32_t> start, type, object;    // by event: the objects of other types in it
};

Surroundings surroundings_of(const Ocel& log, const std::string& own_type, const Told& told) {
  Surroundings found;
  std::vector<std::uint32_t> type_of(log.objects.size(), kNoValue);
  std::map<std::string_view, std::uint32_t> known;
  for (std::uint32_t row = 0; row < log.objects.size(); ++row) {
    const auto& name = log.objects[row].type;
    if (name == own_type) continue;
    const auto [at, added] = known.emplace(name, static_cast<std::uint32_t>(found.types.size()));
    if (added) found.types.push_back(name), found.rows.emplace_back();
    type_of[row] = at->second;
    found.rows[at->second].push_back(row);
  }
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto sequenced = ocel_ids::sequences_of(log, ids);
  const auto& sequences = *sequenced;
  found.start.assign(log.events.size() + 1, 0);
  const auto each_other = [&](const auto& seen) {
    for (std::size_t i = 0; i < ids.event_of.size(); ++i)
      if (ids.listed(i))
        if (const auto row = ids.object_row[ids.object_of[i]]; type_of[row] != kNoValue) seen(ids.event_row[ids.event_of[i]], row);
  };
  each_other([&](std::uint32_t event, std::uint32_t) { ++found.start[event + 1]; });
  std::partial_sum(found.start.begin(), found.start.end(), found.start.begin());
  found.type.resize(found.start.back());
  found.object.resize(found.start.back());
  auto next = found.start;
  each_other([&](std::uint32_t event, std::uint32_t row) {
    found.type[next[event]] = type_of[row];
    found.object[next[event]++] = row;
  });

  std::vector<std::uint32_t> place(log.objects.size(), kNoValue);
  for (std::uint32_t i = 0; i < ids.object_row.size(); ++i) place[ids.object_row[i]] = i;
  const auto types = found.types.size();
  const auto& spans = told.spans;
  const auto& time = told.lives.time;
  found.began.assign(spans.size(), kNoValue);
  found.with.assign(spans.size() * types, kNoValue);
  // The spans of an object stand together.
  std::vector<std::size_t> objects;
  for (std::size_t i = 0; i < spans.size(); ++i)
    if (i == 0 || spans[i].row != spans[i - 1].row) objects.push_back(i);
  objects.push_back(spans.size());
  detail::in_parallel_parts(objects.size() - 1, 5'000, [&](std::size_t begin, std::size_t end) {
    std::vector<std::uint32_t> events, now(types);
    for (auto of = begin; of < end; ++of) {
      const auto at = place[spans[objects[of]].row];
      if (at == kNoValue) continue;
      events.clear();
      for (auto i = sequences.start[at]; i < sequences.start[at + 1]; ++i) {
        const auto event = ids.event_row[ids.event_of[sequences.relation[i]]];
        if (time[event] != std::numeric_limits<std::int64_t>::min()) events.push_back(event);
      }
      const auto earlier = [&](std::uint32_t a, std::uint32_t b) { return time[a] != time[b] ? time[a] < time[b] : a < b; };
      if (!std::is_sorted(events.begin(), events.end(), earlier)) std::sort(events.begin(), events.end(), earlier);
      // Until the first one comes, an object belongs to that one: a request waits for the clerk who takes it on.
      std::fill(now.begin(), now.end(), kNoValue);
      for (const auto event : events)
        for (auto i = found.start[event]; i < found.start[event + 1]; ++i)
          if (now[found.type[i]] == kNoValue) now[found.type[i]] = event;
      std::size_t passed = 0;
      for (auto span = objects[of]; span < objects[of + 1]; ++span) {
        for (; passed < events.size() && time[events[passed]] <= spans[span].from; ++passed)
          for (auto i = found.start[events[passed]]; i < found.start[events[passed] + 1]; ++i) now[found.type[i]] = events[passed];
        if (passed > 0 && time[events[passed - 1]] == spans[span].from) found.began[span] = events[passed - 1];
        std::copy(now.begin(), now.end(), found.with.begin() + static_cast<std::ptrdiff_t>(span * types));
      }
    }
  });
  return found;
}

// `only`: the one way to part them that is asked for.
std::vector<Dimension> dimensions_of(const Ocel& log, const OcelValueHistoryOptions& options, const Told& told, const Surroundings& around,
                                     const OcelValueGroup* only = nullptr) {
  std::vector<Dimension> found;
  const auto asked = [&](std::string_view type, std::string_view attribute) {
    return only == nullptr || (only->by_type == type && only->by_attribute == attribute);
  };
  const auto& spans = told.spans;
  const auto own = rows_of_type(log, options.object_type);
  const ocel_values::Changes changes(log);
  auto names = attributes_of(log, own);
  // The objects' own attributes, with the value they have when the span begins.
  for (const auto& field : changes.fields())
    if (std::find(names.begin(), names.end(), field) == names.end() &&
        std::any_of(own.begin(), own.end(), [&](std::uint32_t row) {
          const auto [from, to] = changes.of(row);
          return std::any_of(from, to, [&](const auto& step) { return changes.fields()[step.field] == field; });
        }))
      names.push_back(field);
  std::vector<const OcelValue*> values(spans.size());
  for (const auto& name : names) {
    if (name == options.attribute || found.size() == kMostDimensions || !asked({}, name)) continue;
    const auto field = static_cast<std::uint32_t>(std::find(changes.fields().begin(), changes.fields().end(), name) - changes.fields().begin());
    const ocel_values::Step *step = nullptr, *end = nullptr;
    for (std::size_t i = 0; i < spans.size(); ++i) {
      if (i == 0 || spans[i].row != spans[i - 1].row) {
        values[i] = first_value(log.objects[spans[i].row], name);
        std::tie(step, end) = changes.of(spans[i].row);
      } else {
        values[i] = values[i - 1];
      }
      for (; step != end && step->time <= spans[i].from; ++step)
        if (step->field == field) values[i] = &step->change->value;
    }
    if (auto groups = grouped(values))
      found.push_back({.type = {}, .attribute = name, .names = std::move(groups->names), .cuts = std::move(groups->cuts), .group = std::move(groups->group), .start = {}});
  }
  // The objects of other types, and what those are like.
  const auto types = around.types.size();
  std::vector<std::uint32_t> group_of(log.objects.size());
  const auto add = [&](std::uint32_t type, const std::string& attribute, std::vector<std::string> group_names, std::vector<double> cuts) {
    Dimension made{.type = around.types[type], .attribute = attribute, .names = std::move(group_names), .cuts = std::move(cuts), .group = {}, .start = {}};
    made.start.reserve(spans.size() + 1);
    made.group.reserve(spans.size());
    bool one_each = true;
    for (std::size_t span = 0; span < spans.size(); ++span) {
      made.start.push_back(static_cast<std::uint32_t>(made.group.size()));
      const auto event = around.with[span * types + type];
      if (event != kNoValue)
        for (auto i = around.start[event]; i < around.start[event + 1]; ++i) {
          if (around.type[i] != type) continue;
          const auto group = group_of[around.object[i]];
          if (group != kNoValue && std::find(made.group.begin() + made.start.back(), made.group.end(), group) == made.group.end())
            made.group.push_back(group);
        }
      one_each = one_each && made.group.size() == made.start.back() + 1;
    }
    made.start.push_back(static_cast<std::uint32_t>(made.group.size()));
    if (one_each) made.start.clear();
    found.push_back(std::move(made));
  };
  for (std::uint32_t type = 0; type < types; ++type) {
    const auto& rows = around.rows[type];
    if (rows.size() < 2 || rows.size() > kMostGroups || found.size() >= kMostDimensions || !asked(around.types[type], {})) continue;
    std::vector<std::string> group_names;
    for (std::uint32_t i = 0; i < rows.size(); ++i) group_of[rows[i]] = i, group_names.push_back(log.objects[rows[i]].id);
    add(type, {}, std::move(group_names), {});
  }
  for (std::uint32_t type = 0; type < types; ++type) {
    const auto& rows = around.rows[type];
    if (rows.size() < 2 || (only != nullptr && (only->by_type != around.types[type] || only->by_attribute.empty()))) continue;
    // What changes is another thing by the time of each event: a mileage, a stock.
    std::vector<char> changed(changes.fields().size());
    for (const auto row : rows)
      for (auto [step, end] = changes.of(row); step != end; ++step) changed[step->field] = 1;
    for (const auto& name : attributes_of(log, rows)) {
      const auto field = std::find(changes.fields().begin(), changes.fields().end(), name);
      if (found.size() >= kMostDimensions || !asked(around.types[type], name) || (field != changes.fields().end() && changed[static_cast<std::size_t>(field - changes.fields().begin())])) continue;
      std::vector<const OcelValue*> given;
      for (const auto row : rows) given.push_back(first_value(log.objects[row], name));
      auto groups = grouped(given);
      // A name for each is the object once more.
      if (!groups || groups->names.size() * 10 > rows.size() * 9) continue;
      for (std::size_t i = 0; i < rows.size(); ++i) group_of[rows[i]] = groups->group[i];
      add(type, name, std::move(groups->names), std::move(groups->cuts));
    }
  }
  return found;
}

// The two sides of a comparison: means over the moments spans begin at, as 180 parcels of one truck are one observation.
struct Side {
  double sum = 0, squares = 0, times = 0;
  void add(double mean) { sum += mean, squares += mean * mean, ++times; }
  Side without(const Side& other) const { return {sum - other.sum, squares - other.squares, times - other.times}; }
  double mean() const { return sum / times; }
  double variance() const { return std::max(0.0, (squares - sum * sum / times) / (times - 1)); }
};

// How sure a difference is, in standard deviations; its sign is the direction.
double sureness(const Side& group, const Side& others) {
  if (group.times < static_cast<double>(kLeastTimes) || others.times < static_cast<double>(kLeastTimes)) return 0;
  // A few that are all alike do not show how much such groups differ: at least as much as the others.
  const auto error = std::max(group.variance(), others.variance()) * (1 / group.times + 1 / others.times);
  if (error <= 0) return 0;
  const auto t = (group.mean() - others.mean()) / std::sqrt(error), free = std::min(group.times, others.times) - 1;
  // Few observations make large values of t likelier.
  const auto z = std::sqrt(free * std::log1p(t * t / free)) * (1 - 2 / (8 * free + 3));
  return t < 0 ? -z : z;
}

struct Candidate {
  double sure = 0;
  std::uint32_t dimension = 0, group = 0;  // of a number: the place of the cut it begins at
  std::size_t spans = 0;
};

struct Finding {
  std::uint32_t value = 0, next = kNoValue;  // kNoValue: about how long, not about what comes then
  std::uint32_t dimension = 0, group = 0;
  std::size_t count = 0, others = 0;
  double typical = 0, others_typical = 0;  // seconds, or shares
  double weight = 0;
  double still = 0;  // seconds: told is how many still have the value after longer than that
};

bool belongs(const Dimension& dimension, std::uint32_t group, std::size_t span) {
  bool in = false;
  const bool number = dimension.names.empty();
  dimension.each(span, [&](std::uint32_t of) { in = in || (number ? of > group : of == group); });
  return in;
}

// Groups whose outcome (a rank, or 0 and 1) differs from the others', the surest first. `rows` are spans by their beginning.
std::vector<Candidate> candidates_of(const std::vector<Dimension>& dimensions, const std::vector<Span>& spans,
                                     const std::vector<std::uint32_t>& rows, const std::vector<double>& outcome) {
  std::vector<Candidate> found;
  struct Part { double sum = 0, count = 0; };
  std::vector<Part> parts;
  std::vector<Side> sides;
  std::vector<std::size_t> counts;
  std::vector<std::uint32_t> touched;
  const auto look = [&](std::uint32_t at, std::size_t groups, const auto& each, const auto& keep) {
    // The last group is of the spans without any.
    parts.assign(groups + 1, {});
    sides.assign(groups + 1, {});
    counts.assign(groups + 1, 0);
    Side all;
    const auto close = [&] {
      for (const auto group : touched) {
        const auto mean = parts[group].sum / parts[group].count;
        sides[group].add(mean);
        all.add(mean);
        parts[group] = {};
      }
      touched.clear();
    };
    for (std::size_t i = 0; i < rows.size(); ++i) {
      if (i > 0 && spans[rows[i]].from != spans[rows[i - 1]].from) close();
      bool any = false;
      const auto take = [&](std::uint32_t group) {
        any = true;
        if (parts[group].count == 0) touched.push_back(group);
        parts[group].sum += outcome[i], ++parts[group].count, ++counts[group];
      };
      each(rows[i], take);
      if (!any) take(static_cast<std::uint32_t>(groups));
    }
    close();
    for (std::uint32_t group = 0; group < groups; ++group) {
      if (counts[group] < kLeastSpans || rows.size() - std::min(rows.size(), counts[group]) < kLeastSpans) continue;
      if (const auto sure = sureness(sides[group], all.without(sides[group])); std::abs(sure) >= kSure)
        keep(Candidate{sure, at, group, counts[group]});
    }
  };
  for (std::uint32_t at = 0; at < dimensions.size(); ++at) {
    const auto& dimension = dimensions[at];
    if (!dimension.names.empty()) {
      look(at, dimension.names.size(), [&](std::size_t span, const auto& take) { dimension.each(span, take); },
           [&](const Candidate& candidate) { found.push_back(candidate); });
      continue;
    }
    // A number: from each cut on against those below it. Both sides say the same; the upper one is told.
    for (std::uint32_t cut = 0; cut < dimension.cuts.size(); ++cut)
      look(at, 2, [&](std::size_t span, const auto& take) {
        bool above = false, any = false;
        dimension.each(span, [&](std::uint32_t band) { any = true, above = above || band > cut; });
        if (any) take(above ? 1u : 0u);
      }, [&](const Candidate& candidate) { if (candidate.group == 1) found.push_back({candidate.sure, at, cut, candidate.spans}); });
  }
  std::stable_sort(found.begin(), found.end(), [](const Candidate& a, const Candidate& b) { return std::abs(a.sure) > std::abs(b.sure); });
  // Two groups that part all between them say the same, and so do a workshop and the only country it is alone in: of those
  // about as sure as the first, the smallest group is told, and of its equals the first way to part them.
  const auto sure = std::find_if(found.begin(), found.end(), [&](const Candidate& candidate) { return std::abs(candidate.sure) < 0.9 * std::abs(found.front().sure); });
  const auto told = std::min_element(found.begin(), sure, [](const Candidate& a, const Candidate& b) {
    return a.spans != b.spans ? a.spans < b.spans : a.dimension < b.dimension;
  });
  if (told != sure) std::rotate(found.begin(), told, told + 1);
  return found;
}

double middle(std::vector<double>& values) {
  if (values.empty()) return 0;
  const auto at = values.begin() + static_cast<std::ptrdiff_t>(values.size() / 2);
  std::nth_element(values.begin(), at, values.end());
  return *at;
}

double seconds(const Span& span) { return static_cast<double>(span.to - span.from) / static_cast<double>(kSecond); }

// `rows`: the spans of one value that gave way to another, by their beginning.
// `settled`: those that began early enough to have lasted `still` seconds by the end of the log, with the ones that go on.
void findings_of(const std::vector<Dimension>& dimensions, const std::vector<Span>& spans, const std::vector<std::uint32_t>& rows,
                 const std::vector<std::uint32_t>& settled, double still, std::uint32_t value, std::vector<Finding>& found) {
  if (rows.size() < 2 * kLeastSpans) return;
  std::vector<double> outcome, in, out;
  // A second cause is looked for among the spans the first one does not explain.
  const auto tell = [&](const std::vector<std::uint32_t>& rows, std::uint32_t next, const auto& outcomes, const auto& compare) {
    auto left = rows;
    for (int turn = 0; turn < 3; ++turn) {
      if (left.size() < 2 * kLeastSpans) return;
      outcome.clear();
      outcomes(left);
      bool told = false;
      std::size_t tried = 0;
      for (const auto& candidate : candidates_of(dimensions, spans, left, outcome)) {
        if (++tried > 25) break;
        const auto& dimension = dimensions[candidate.dimension];
        Finding finding{.value = value, .next = next, .dimension = candidate.dimension, .group = candidate.group};
        // It must hold where the earlier ones are left out as well as in the figures that are told.
        if (!compare(left, dimension, finding) || !compare(rows, dimension, finding)) continue;
        found.push_back(finding);
        std::erase_if(left, [&](std::uint32_t span) { return belongs(dimension, candidate.group, span); });
        told = true;
        break;
      }
      if (!told) return;
    }
  };
  tell(rows, kNoValue, [&](const std::vector<std::uint32_t>& of) {
    std::vector<std::uint32_t> order(of.size());
    std::iota(order.begin(), order.end(), 0u);
    const auto lasts = [&](std::uint32_t i) { return spans[of[i]].to - spans[of[i]].from; };
    std::sort(order.begin(), order.end(), [&](auto a, auto b) { return lasts(a) < lasts(b); });
    outcome.resize(of.size());
    for (std::size_t i = 0; i < order.size();) {
      auto end = i + 1;
      while (end < order.size() && lasts(order[end]) == lasts(order[i])) ++end;
      for (auto at = i; at < end; ++at) outcome[order[at]] = static_cast<double>(i + end) / 2 / static_cast<double>(order.size());
      i = end;
    }
  }, [&](const std::vector<std::uint32_t>& of, const Dimension& dimension, Finding& finding) {
    in.clear(), out.clear();
    for (const auto span : of) (belongs(dimension, finding.group, span) ? in : out).push_back(seconds(spans[span]));
    finding.count = in.size(), finding.others = out.size();
    finding.typical = middle(in), finding.others_typical = middle(out);
    finding.weight = static_cast<double>(in.size()) * std::abs(finding.typical - finding.others_typical);
    const auto [less, more] = std::minmax(finding.typical, finding.others_typical);
    return more >= 1.5 * less && more > 0;
  });
  // How many of each side `hits`, as shares; told where it is clearly more of the group.
  const auto share_of = [](const std::vector<std::uint32_t>& of, const Dimension& dimension, Finding& finding, const auto& hits) {
    std::array<double, 2> all{}, hit{};
    for (const auto span : of) {
      const auto side = belongs(dimension, finding.group, span) ? 0u : 1u;
      ++all[side], hit[side] += hits(span);
    }
    finding.count = static_cast<std::size_t>(all[0]), finding.others = static_cast<std::size_t>(all[1]);
    finding.typical = hit[0] / std::max(1.0, all[0]), finding.others_typical = hit[1] / std::max(1.0, all[1]);
    finding.weight = all[0] * (finding.typical - finding.others_typical);
    return finding.typical >= 0.05 && finding.typical >= 1.5 * finding.others_typical && finding.typical - finding.others_typical >= 0.04;
  };
  // What never came: those are in none of the times above.
  if (static_cast<std::size_t>(std::count_if(settled.begin(), settled.end(), [&](auto span) { return spans[span].last; })) >= kLeastSpans / 2)
    tell(settled, kNoValue, [&](const std::vector<std::uint32_t>& of) {
      for (const auto span : of) outcome.push_back(spans[span].last);
    }, [&](const std::vector<std::uint32_t>& of, const Dimension& dimension, Finding& finding) {
      finding.still = still;
      return share_of(of, dimension, finding, [&](std::uint32_t span) { return spans[span].last; });
    });
  // What comes then: all but the usual value, whose share the others make up.
  std::map<std::uint32_t, std::size_t> comes;
  for (const auto span : rows) ++comes[spans[span + 1].value];
  std::vector<std::pair<std::size_t, std::uint32_t>> next;
  for (const auto& [to, times] : comes) next.emplace_back(times, to);
  std::stable_sort(next.begin(), next.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  for (std::size_t i = 1; i < std::min<std::size_t>(6, next.size()); ++i) {
    const auto to = next[i].second;
    if (to == kNoValue || next[i].first < kLeastSpans) continue;
    tell(rows, to, [&](const std::vector<std::uint32_t>& of) {
      for (const auto span : of) outcome.push_back(spans[span + 1].value == to);
    }, [&](const std::vector<std::uint32_t>& of, const Dimension& dimension, Finding& finding) {
      return share_of(of, dimension, finding, [&](std::uint32_t span) { return spans[span + 1].value == to; });
    });
  }
}

void write_text(std::ostringstream& out, std::string_view text) {
  std::string quoted;
  detail::append_json_text(quoted, text);
  out << quoted;
}
void write_number(std::ostringstream& out, double value) {
  const auto shown = std::abs(value) < 1e12 ? std::round(value * 1000) / 1000 : value;
  if (std::isfinite(shown)) out << (shown == 0 ? 0.0 : shown);
  else out << "null";
}

// How long a value lasts at most but for the longest two in a hundred, in seconds; nothing where it hardly ever ended.
std::optional<double> long_stay(const std::vector<Span>& spans, const std::vector<std::uint32_t>& rows) {
  if (rows.size() < kLeastSpans) return std::nullopt;
  std::vector<double> times;
  for (const auto span : rows) times.push_back(seconds(spans[span]));
  const auto at = times.begin() + static_cast<std::ptrdiff_t>(kLong * static_cast<double>(times.size()));
  std::nth_element(times.begin(), at, times.end());
  return *at;
}

// Whether a span had the time to last that long before the log ended, and either gave way or goes on.
bool settled(const Span& span, const Told& told, double still) {
  return static_cast<double>(told.end - span.from) / static_cast<double>(kSecond) > still && (!span.last || span.to == kNever);
}

}  // namespace

std::vector<char> ocel_objects_of_value_group(const Ocel& log, const OcelValueGroup& group) {
  OcelValueHistoryOptions options;
  options.object_type = group.object_type, options.attribute = group.attribute;
  const auto told = told_of(log, group.object_type, group.attribute, group.whole);
  const auto& spans = told.spans;
  const auto around = group.by_type.empty() ? Surroundings{} : surroundings_of(log, group.object_type, told);
  const auto dimensions = dimensions_of(log, options, told, around, &group);
  if (dimensions.empty())
    throw std::invalid_argument("The " + group.object_type + " objects cannot be parted by " + (group.by_type.empty() ? "" : group.by_type + " ") + group.by_attribute + ".");
  const auto& dimension = dimensions.front();
  const auto named = [&](const std::string& name) {
    for (std::uint32_t i = 0; i < told.names.size(); ++i)
      if (told.names.name(i) == name) return i;
    throw std::invalid_argument("No " + group.object_type + " has the " + group.attribute + " " + name + ".");
  };
  const auto value = named(group.value), next = group.next ? named(*group.next) : kNoValue;
  // The groups asked for: one by its name, or the bands of a number between the limits, which were rounded as they were written.
  std::vector<char> asked(dimension.groups());
  const auto close = [](double a, double b) { return std::abs(a - b) <= 0.00051 + 1e-9 * std::abs(b); };
  for (std::uint32_t i = 0; i < asked.size(); ++i) {
    if (!dimension.names.empty()) {
      asked[i] = group.name && dimension.names[i] == *group.name;
      continue;
    }
    const auto from = i == 0 ? -std::numeric_limits<double>::infinity() : dimension.cuts[i - 1];
    asked[i] = !group.name && (!group.from || from > *group.from || close(from, *group.from)) &&
               (!group.below || (from < *group.below && !close(from, *group.below)));
  }
  const auto known = [&](const std::optional<double>& limit) {
    return !limit || std::any_of(dimension.cuts.begin(), dimension.cuts.end(), [&](double cut) { return close(cut, *limit); });
  };
  if (std::find(asked.begin(), asked.end(), 1) == asked.end() || !known(group.from) || !known(group.below))
    throw std::invalid_argument("The log has no such group.");
  std::vector<std::uint32_t> rows;
  for (std::uint32_t i = 0; i < spans.size(); ++i)
    if (spans[i].value == value && !spans[i].last) rows.push_back(i);
  const auto still = group.still ? long_stay(spans, rows) : std::nullopt;
  std::vector<char> kept(log.objects.size());
  for (std::uint32_t i = 0; i < spans.size(); ++i) {
    const auto& span = spans[i];
    if (span.value != value) continue;
    if (group.still ? !still || !span.last || !settled(span, told, *still) : span.last || (group.next && spans[i + 1].value != next)) continue;
    dimension.each(i, [&](std::uint32_t of) { if (asked[of]) kept[span.row] = 1; });
  }
  return kept;
}

std::string ocel_value_reasons_json(const Ocel& log, const OcelValueHistoryOptions& options) {
  const auto told = told_of(log, options.object_type, options.attribute, options.whole);
  std::ostringstream out;
  out.precision(15);
  out << "{\"family\":\"OCEL_VALUE_REASONS\",\"object_type\":";
  write_text(out, options.object_type);
  out << ",\"attribute\":";
  write_text(out, options.attribute);
  if (told.kind(options) != Told::Kind::kValues) {
    out << ",\"values\":[],\"turns\":[],\"dimensions\":[],\"findings\":[]}";
    return out.str();
  }
  const auto& spans = told.spans;
  const auto around = surroundings_of(log, options.object_type, told);
  const auto dimensions = dimensions_of(log, options, told, around);
  const auto by_use = told.by_use();
  const auto shown = told.shown(options);
  std::vector<std::uint32_t> series(told.names.size(), kNoValue);
  for (std::uint32_t i = 0; i < shown; ++i) series[by_use[i]] = i;
  std::vector<std::vector<std::uint32_t>> rows(shown);
  for (std::uint32_t i = 0; i < spans.size(); ++i)
    if (spans[i].value != kNoValue && series[spans[i].value] != kNoValue && !spans[i].last) rows[series[spans[i].value]].push_back(i);
  std::vector<std::vector<Finding>> parts(shown);
  detail::in_parallel_tasks(shown, spans.size(), 20'000, [&](std::size_t value) {
    const auto by_beginning = [&](auto a, auto b) { return spans[a].from < spans[b].from; };
    std::stable_sort(rows[value].begin(), rows[value].end(), by_beginning);
    std::vector<std::uint32_t> all;
    const auto still = long_stay(spans, rows[value]);
    if (still) {
      for (std::uint32_t i = 0; i < spans.size(); ++i)
        if (spans[i].value == by_use[value] && settled(spans[i], told, *still)) all.push_back(i);
      std::stable_sort(all.begin(), all.end(), by_beginning);
    }
    findings_of(dimensions, spans, rows[value], all, still.value_or(0), static_cast<std::uint32_t>(value), parts[value]);
  });
  std::vector<Finding> stays, turns, never;
  for (const auto& part : parts)
    for (const auto& finding : part) (finding.still > 0 ? never : finding.next == kNoValue ? stays : turns).push_back(finding);
  const auto heavier = [](const Finding& a, const Finding& b) { return a.weight > b.weight; };
  std::stable_sort(stays.begin(), stays.end(), heavier);
  std::stable_sort(turns.begin(), turns.end(), heavier);
  stays.resize(std::min<std::size_t>(stays.size(), 6));
  turns.resize(std::min<std::size_t>(turns.size(), 4));
  stays.insert(stays.end(), turns.begin(), turns.end());
  // What waits until today comes first: something can still be done about it.
  std::stable_sort(never.begin(), never.end(), heavier);
  never.resize(std::min<std::size_t>(never.size(), 3));
  stays.insert(stays.begin(), never.begin(), never.end());

  out << ",\"values\":[";
  for (std::uint32_t value = 0; value < shown; ++value) {
    // What it begins with, and what comes then: the three most frequent.
    std::map<std::string_view, std::size_t> begins;
    std::map<std::uint32_t, std::size_t> next;
    std::size_t times = 0;
    for (std::uint32_t i = 0; i < spans.size(); ++i) {
      if (spans[i].value != by_use[value]) continue;
      ++times;
      if (around.began[i] != kNoValue) ++begins[log.events[around.began[i]].activity];
      if (!spans[i].last) ++next[spans[i + 1].value];
    }
    const auto write_most = [&](const auto& counts, const auto& name) {
      std::vector<std::pair<std::size_t, typename std::decay_t<decltype(counts)>::key_type>> most;
      for (const auto& [key, count] : counts) most.emplace_back(count, key);
      std::stable_sort(most.begin(), most.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
      for (std::size_t i = 0; i < std::min<std::size_t>(3, most.size()); ++i) {
        out << (i ? ",[" : "[");
        name(most[i].second);
        out << ',' << most[i].first << ']';
      }
    };
    out << (value ? ",{\"value\":" : "{\"value\":");
    write_text(out, told.names.name(by_use[value]));
    out << ",\"times\":" << times << ",\"left\":" << rows[value].size() << ",\"begins\":[";
    write_most(begins, [&](std::string_view step) { write_text(out, step); });
    out << "],\"next\":[";
    write_most(next, [&](std::uint32_t to) { if (to == kNoValue) out << "null"; else write_text(out, told.names.name(to)); });
    out << "]}";
  }
  // What is told to come more often after a value has its share in every table.
  std::vector<std::pair<std::uint32_t, std::uint32_t>> pairs;
  for (const auto& finding : stays)
    if (const std::pair pair(finding.value, finding.next); finding.next != kNoValue && std::find(pairs.begin(), pairs.end(), pair) == pairs.end())
      pairs.push_back(pair);
  out << "],\"turns\":[";
  for (std::size_t i = 0; i < pairs.size(); ++i) {
    out << (i ? ",[" : "[");
    write_text(out, told.names.name(by_use[pairs[i].first]));
    out << ',';
    write_text(out, told.names.name(pairs[i].second));
    out << ']';
  }
  out << "],\"dimensions\":[";
  for (std::uint32_t at = 0; at < dimensions.size(); ++at) {
    const auto& dimension = dimensions[at];
    const bool number = dimension.names.empty();
    // The bands of a number two and two, ten rows are more than a table needs; a row begins where a finding does.
    std::vector<std::uint32_t> starts;  // of numbers: each row's first band
    if (number)
      for (std::uint32_t band = 0; band < dimension.groups(); ++band)
        if (dimension.cuts.size() <= 5 || band % 2 == 0 ||
            std::any_of(stays.begin(), stays.end(), [&](const Finding& finding) { return finding.dimension == at && finding.group + 1 == band; }))
          starts.push_back(band);
    const auto row_of = [&](std::uint32_t group) {
      return number ? static_cast<std::uint32_t>(std::upper_bound(starts.begin(), starts.end(), group) - starts.begin() - 1) : group;
    };
    const std::size_t groups = number ? starts.size() : dimension.groups();
    struct Row { std::size_t objects = 0, spans = 0; std::uint32_t last = kNoValue; };
    std::vector<Row> about(groups);
    for (std::size_t i = 0; i < spans.size(); ++i)
      dimension.each(i, [&](std::uint32_t group) {
        auto& row = about[row_of(group)];
        ++row.spans;
        if (std::exchange(row.last, spans[i].row) != spans[i].row) ++row.objects;
      });
    std::vector<std::uint32_t> order(groups);
    std::iota(order.begin(), order.end(), 0u);
    if (!number) {
      // The groups told of come first, then the largest; there may be hundreds.
      std::vector<char> named(groups);
      for (const auto& finding : stays)
        if (finding.dimension == at) named[finding.group] = 1;
      std::stable_sort(order.begin(), order.end(), [&](auto a, auto b) { return std::pair(named[a], about[a].objects) > std::pair(named[b], about[b].objects); });
      order.resize(std::min<std::size_t>(order.size(), 15));
    }
    std::erase_if(order, [&](std::uint32_t group) { return about[group].objects == 0; });
    std::vector<std::uint32_t> place(groups, kNoValue);
    for (std::uint32_t i = 0; i < order.size(); ++i) place[order[i]] = i;
    std::vector<std::vector<double>> cells(order.size() * shown);
    std::vector<std::pair<std::size_t, std::size_t>> shares(order.size() * pairs.size());  // left, and to the pair's next value
    for (std::size_t value = 0; value < shown; ++value)
      for (const auto i : rows[value]) {
        std::uint32_t before = kNoValue;  // two bands of one row are one
        dimension.each(i, [&](std::uint32_t group) {
          const auto row = place[row_of(group)];
          if (row == kNoValue || std::exchange(before, row) == row) return;
          cells[row * shown + value].push_back(seconds(spans[i]));
          for (std::size_t pair = 0; pair < pairs.size(); ++pair)
            if (pairs[pair].first == value) {
              ++shares[row * pairs.size() + pair].first;
              shares[row * pairs.size() + pair].second += spans[i + 1].value == pairs[pair].second;
            }
        });
      }
    out << (at ? ",{\"type\":" : "{\"type\":");
    if (dimension.type.empty()) out << "null"; else write_text(out, dimension.type);
    out << ",\"attribute\":";
    if (dimension.attribute.empty()) out << "null"; else write_text(out, dimension.attribute);
    out << ",\"different\":" << (number ? 0 : std::count_if(about.begin(), about.end(), [](const Row& row) { return row.objects > 0; })) << ",\"groups\":[";
    for (std::size_t i = 0; i < order.size(); ++i) {
      out << (i ? ",{" : "{");
      if (number) {
        const auto first = starts[order[i]];
        const auto last = order[i] + 1 < starts.size() ? starts[order[i] + 1] - 1 : static_cast<std::uint32_t>(dimension.cuts.size());
        out << "\"from\":";
        if (first == 0) out << "null"; else write_number(out, dimension.cuts[first - 1]);
        out << ",\"below\":";
        if (last >= dimension.cuts.size()) out << "null"; else write_number(out, dimension.cuts[last]);
      } else {
        out << "\"name\":";
        write_text(out, dimension.names[order[i]]);
      }
      out << ",\"objects\":" << about[order[i]].objects << ",\"stays\":[";
      for (std::size_t value = 0; value < shown; ++value) {
        auto& cell = cells[i * shown + value];
        if (value) out << ',';
        if (cell.empty()) {
          out << "null";
          continue;
        }
        out << '[' << cell.size() << ',';
        write_number(out, middle(cell));
        out << ']';
      }
      out << "],\"shares\":[";
      for (std::size_t pair = 0; pair < pairs.size(); ++pair) {
        const auto [left, to] = shares[i * pairs.size() + pair];
        if (pair) out << ',';
        if (left == 0) out << "null";
        else write_number(out, static_cast<double>(to) / static_cast<double>(left));
      }
      out << "]}";
    }
    out << "]}";
  }
  out << "],\"findings\":[";
  for (std::size_t i = 0; i < stays.size(); ++i) {
    const auto& finding = stays[i];
    const auto& dimension = dimensions[finding.dimension];
    out << (i ? ",{\"value\":" : "{\"value\":");
    write_text(out, told.names.name(by_use[finding.value]));
    if (finding.next != kNoValue) {
      out << ",\"next\":";
      write_text(out, told.names.name(finding.next));
    }
    if (finding.still > 0) {
      out << ",\"still_s\":";
      write_number(out, finding.still);
    }
    out << ",\"dimension\":" << finding.dimension;
    if (dimension.names.empty()) {
      out << ",\"from\":";
      write_number(out, dimension.cuts[finding.group]);
    } else {
      out << ",\"name\":";
      write_text(out, dimension.names[finding.group]);
    }
    out << ",\"count\":" << finding.count << ",\"others\":" << finding.others << ",\"typical\":";
    write_number(out, finding.typical);
    out << ",\"others_typical\":";
    write_number(out, finding.others_typical);
    out << '}';
  }
  out << "]}";
  return out.str();
}

}  // namespace minera
