// Round LM-C313: what the objects of one type have to do with those of the others. Flattened, an order is only its own
// steps: who did each of them, whose order it is, how many items it has and who supplies them are other objects of the
// same events, and pm4py's flattening drops them all. The app opens one type's objects as a log with them.
//
//   people ("employees")             who did each step, as the event's resource
//   one for each case ("customers")  a column of the case, with that object's own attributes beside it ("customers region")
//   few, one a step ("machines")     a column of the events
//   several ("items")                how many a case has ("number of items"), where one step has several, and the values of theirs that come back
//                                    ("items supplier": "Brandt; Kessler")
#pragma once

#include "minera/event_log.hpp"
#include "minera/ocel.hpp"
#include "ocel_changing_values.hpp"
#include "ocel_ids.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace minera::ocel_related {

// Whether a type of objects is people who do the steps. A customer or a patient is what a case is about.
inline bool are_people(std::string_view type) {
  std::string name;
  for (const char c : type) name.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
  static constexpr std::array<std::string_view, 24> kPeople{
      "employee", "resource", "staff", "worker", "clerk", "operator", "nurse", "doctor", "physician", "technician",
      "recruiter", "manager", "approver", "handler", "salesperson", "sales person", "sales_person", "sales rep",
      "personnel", "agent", "mitarbeiter", "bearbeiter", "empleado", "medewerker"};
  if (std::any_of(kPeople.begin(), kPeople.end(), [&](std::string_view word) { return name.find(word) != std::string::npos; }))
    return true;
  return name == "user" || name == "users" || name == "person" || name == "persons" || name == "people";
}

class Columns {
 public:
  using Convert = std::function<std::optional<EventAttribute>(const OcelObject&, const OcelAttribute&)>;
  using Taken = std::function<bool(const std::string&)>;

  // `cases`: the rows of the objects that are the cases. `taken`: whether a column of that name is there already.
  Columns(const Ocel& log, const ocel_ids::Relations& ids, const ocel_ids::ObjectSequences& sequences,
          const std::vector<std::uint32_t>& cases, const std::string& own_type, Convert convert, const Taken& taken)
      : log_(log), convert_(std::move(convert)) {
    number_types();
    const auto own = type_index_.find(own_type);
    if (own == type_index_.end() || types_.size() < 2) return;
    // The objects of the other types by event, each once.
    std::vector<std::uint32_t> begins(log.events.size() + 1), others;
    const auto each_other = [&](const auto& seen) {
      for (std::size_t i = 0; i < log.relations.size(); ++i)
        if (ids.listed(i))
          if (const auto object = ids.object_row[ids.object_of[i]]; type_of_[object] != own->second)
            seen(ids.event_row[ids.event_of[i]], object);
    };
    each_other([&](std::uint32_t event, std::uint32_t) { ++begins[event + 1]; });
    for (std::size_t i = 1; i < begins.size(); ++i) begins[i] += begins[i - 1];
    others.resize(begins.back());
    auto next = begins;
    each_other([&](std::uint32_t event, std::uint32_t object) { others[next[event]++] = object; });
    // And what the log links to each other without an event (an invoice to its order).
    std::unordered_map<std::uint32_t, std::vector<std::uint32_t>> linked;
    if (!log.o2o.empty()) {
      const auto row = [&](const std::string& id) {
        const auto place = ids.objects.find(id);
        return place == ocel_ids::kNoPlace ? place : ids.object_row[place];
      };
      for (const auto& link : log.o2o) {
        const auto a = row(link.source_id), b = row(link.target_id);
        if (a == ocel_ids::kNoPlace || b == ocel_ids::kNoPlace) continue;
        if (type_of_[a] == own->second && type_of_[b] != own->second) linked[a].push_back(b);
        if (type_of_[b] == own->second && type_of_[a] != own->second) linked[b].push_back(a);
      }
    }
    std::vector<Seen> seen(types_.size());
    std::vector<std::vector<std::uint32_t>> of_case(cases.size());  // each case's others
    std::vector<std::uint32_t> stamp(log.objects.size()), of_type(types_.size());
    std::vector<char> used(log.events.size()), met(log.objects.size());
    std::size_t work = 0;
    for (std::size_t t = 0; t < cases.size(); ++t) {
      auto& mine = of_case[t];
      const auto add = [&](std::uint32_t object) {
        if (std::exchange(stamp[object], static_cast<std::uint32_t>(t + 1)) != t + 1) mine.push_back(object);
      };
      auto before = ocel_ids::kNoPlace;
      for (auto i = sequences.start[cases[t]]; i < sequences.start[cases[t] + 1]; ++i) {
        const auto event = ids.event_row[ids.event_of[sequences.relation[i]]];
        if (event == before) continue;
        before = event;
        for (auto o = begins[event]; o < begins[event + 1]; ++o) add(others[o]);
        // A few events with thousands of objects on both sides: nothing is said beside them.
        if ((work += begins[event + 1] - begins[event]) > kMostWork) return;
        if (!std::exchange(used[event], 1)) count_on_event(others, begins[event], begins[event + 1], seen);
      }
      if (const auto found = linked.find(cases[t]); found != linked.end())
        for (const auto object : found->second) add(object);
      std::fill(of_type.begin(), of_type.end(), 0);
      for (const auto object : mine) {
        ++of_type[type_of_[object]];
        if (!std::exchange(met[object], 1)) ++seen[type_of_[object]].objects;
      }
      for (std::size_t type = 0; type < types_.size(); ++type) {
        if (of_type[type] == 0) continue;
        ++seen[type].cases;
        seen[type].most = std::max(seen[type].most, of_type[type]);
      }
    }
    const bool named = std::any_of(log.events.begin(), log.events.end(), [](const OcelEvent& event) {
      return std::any_of(event.attributes.begin(), event.attributes.end(), [](const OcelAttribute& attribute) {
        return attribute.key == "org:resource" || attribute.key == "resource";
      });
    });
    std::set<std::string> names;
    const auto free_name = [&](std::string name) {
      while (taken(name) || !names.insert(name).second) name += " (linked)";
      return name;
    };
    const auto fields = attributes_of_types(met);
    std::optional<ocel_values::Changes> changes;
    if (!log.object_changes.empty()) changes.emplace(log);
    for (std::size_t type = 0; type < types_.size(); ++type) {
      if (type == own->second || seen[type].cases == 0) continue;
      const std::string name(types_[type]);
      // What changes while the object lives has no one value to say.
      std::vector<const std::pair<const std::string, Field>*> kept;
      std::vector<char> changing;
      if (changes) {
        std::vector<std::uint32_t> rows;
        for (std::uint32_t row = 0; row < log.objects.size(); ++row)
          if (type_of_[row] == type) rows.push_back(row);
        changing = changes->changing(rows);
      }
      for (const auto& field : fields[type]) {
        bool changed = false;
        for (std::size_t i = 0; i < changing.size(); ++i) changed = changed || (changing[i] && changes->fields()[i] == field.first);
        if (!changed && kept.size() < kMostFields) kept.push_back(&field);
      }
      const bool people = are_people(name) && seen[type].events > 0;
      if (people || (seen[type].most > 1 && seen[type].on_one == 1 && seen[type].objects > 1 && seen[type].objects * 5 <= seen[type].cases)) {
        auto& column = on_events_.emplace_back();
        column.resource = people && !named && !std::exchange(has_resource_, true);
        column.key = column.resource ? std::string() : free_name(name);
        column.object.assign(log.events.size(), ocel_ids::kNoPlace);
        for (std::uint32_t event = 0; event < log.events.size(); ++event) {
          if (!used[event]) continue;
          for (auto o = begins[event]; o < begins[event + 1]; ++o) {
            if (type_of_[others[o]] != type || column.object[event] == others[o]) continue;
            if (column.object[event] == ocel_ids::kNoPlace) { column.object[event] = others[o]; continue; }
            auto& text = column.several.try_emplace(event, log.objects[column.object[event]].id).first->second;
            text += ", " + log.objects[others[o]].id;
          }
        }
        for (const auto* field : kept)
          if (field->second.comes_back()) column.fields.emplace_back(field->first, free_name(name + " " + field->first));
        continue;
      }
      if (seen[type].most == 1) {
        auto& column = on_cases_.emplace_back();
        column.key = free_name(name);
        column.object.assign(cases.size(), ocel_ids::kNoPlace);
        for (std::size_t t = 0; t < cases.size(); ++t)
          for (const auto object : of_case[t])
            if (type_of_[object] == type) column.object[t] = object;
        // A number each of them has once, an order's price beside each of its items, would count a few orders many times over.
        const bool shared = seen[type].objects * 3 <= seen[type].cases * 2;
        for (const auto* field : kept)
          if (!shared || field->second.texts) column.fields.emplace_back(field->first, free_name(name + " " + field->first));
        continue;
      }
      // Where each comes by a step of its own, their number only says how often that step was done.
      if (seen[type].on_one != 1) {
        auto& number = numbers_.emplace_back();
        number.key = free_name("number of " + name);
        number.count.assign(cases.size(), 0);
        for (std::size_t t = 0; t < cases.size(); ++t)
          for (const auto object : of_case[t]) number.count[t] += type_of_[object] == type;
      }
      for (const auto* field : kept) {
        if (!field->second.comes_back()) continue;
        auto& list = lists_.emplace_back();
        list.key = free_name(name + " " + field->first);
        list.text.resize(cases.size());
        for (std::size_t t = 0; t < cases.size(); ++t) {
          std::set<std::string_view> values;
          for (const auto object : of_case[t])
            if (type_of_[object] == type)
              if (const auto* value = text_of(log.objects[object], field->first)) values.insert(*value);
          for (const auto value : values) (list.text[t] += list.text[t].empty() ? "" : "; ") += value;
        }
      }
    }
  }

  // The columns of the t-th case.
  void add_to(Trace& trace, std::size_t t) const {
    for (const auto& column : on_cases_) {
      if (column.object[t] == ocel_ids::kNoPlace) continue;
      const auto& object = log_.objects[column.object[t]];
      trace.attributes.push_back({column.key, object.id, AttributeKind::kString});
      add_fields(object, column.fields, trace.attributes);
    }
    for (const auto& column : numbers_)
      trace.attributes.push_back({column.key, std::to_string(column.count[t]), AttributeKind::kInt});
    for (const auto& column : lists_)
      if (!column.text[t].empty()) trace.attributes.push_back({column.key, column.text[t], AttributeKind::kString});
  }

  // Those of the event in this row of the log.
  void add_to(Event& event, std::uint32_t row) const {
    for (const auto& column : on_events_) {
      if (column.object[row] == ocel_ids::kNoPlace) continue;
      const auto& object = log_.objects[column.object[row]];
      const auto several = column.several.find(row);
      const auto& text = several == column.several.end() ? object.id : several->second;
      if (column.resource) {
        event.resource = text;
        event.resource_state = FirstClassAttributeState::kPresent;
      } else {
        event.attributes.push_back({column.key, text, AttributeKind::kString});
      }
      if (several == column.several.end()) add_fields(object, column.fields, event.attributes);
    }
  }

 private:
  static constexpr std::size_t kMostWork = 50'000'000, kMostFields = 20, kMostValues = 50;
  struct Seen {
    std::size_t cases = 0, events = 0, objects = 0;
    std::uint32_t most = 0, on_one = 0;  // of one case, of one event
  };
  // What the objects of a type have under one name.
  struct Field {
    std::set<std::string_view> values;  // the texts, up to one more than kMostValues
    std::size_t objects = 0;
    bool texts = true;
    // A few texts that many of them share: a supplier, a region.
    [[nodiscard]] bool comes_back() const { return texts && values.size() > 1 && values.size() <= kMostValues && values.size() * 2 <= objects; }
  };
  using Named = std::vector<std::pair<std::string, std::string>>;  // an attribute, and its column
  struct OnCases { std::string key; std::vector<std::uint32_t> object; Named fields; };
  struct OnEvents { std::string key; bool resource = false; std::vector<std::uint32_t> object; std::unordered_map<std::uint32_t, std::string> several; Named fields; };
  struct Number { std::string key; std::vector<std::uint32_t> count; };
  struct List { std::string key; std::vector<std::string> text; };

  void number_types() {
    type_of_.reserve(log_.objects.size());
    for (const auto& object : log_.objects) {
      const auto [found, added] = type_index_.try_emplace(object.type, static_cast<std::uint32_t>(types_.size()));
      if (added) types_.push_back(object.type);
      type_of_.push_back(found->second);
    }
  }

  void count_on_event(const std::vector<std::uint32_t>& others, std::uint32_t begin, std::uint32_t end, std::vector<Seen>& seen) const {
    for (auto o = begin; o < end; ++o) {
      const auto type = type_of_[others[o]];
      std::uint32_t alike = 0;
      bool first = true;
      for (auto other = begin; other < end && alike < 2; ++other) {
        if (type_of_[others[other]] != type) continue;
        first = first && other >= o;
        // Named twice on one event, it is still one.
        alike += alike == 0 || others[other] != others[o] ? 1 : 0;
      }
      if (first) ++seen[type].events;
      seen[type].on_one = std::max(seen[type].on_one, alike);
    }
  }

  std::vector<std::map<std::string, Field>> attributes_of_types(const std::vector<char>& met) const {
    std::vector<std::map<std::string, Field>> fields(types_.size());
    for (std::size_t row = 0; row < log_.objects.size(); ++row) {
      if (!met[row]) continue;
      for (const auto& attribute : log_.objects[row].attributes) {
        if (!ocel_values::present(attribute.value)) continue;
        auto& field = fields[type_of_[row]][attribute.key];
        ++field.objects;
        const auto* text = std::get_if<std::string>(&attribute.value);
        if (text == nullptr) field.texts = false;
        else if (field.values.size() <= kMostValues) field.values.insert(*text);
      }
    }
    return fields;
  }

  static const std::string* text_of(const OcelObject& object, const std::string& key) {
    for (const auto& attribute : object.attributes)
      if (attribute.key == key && ocel_values::present(attribute.value)) return std::get_if<std::string>(&attribute.value);
    return nullptr;
  }

  template <class Attributes>
  void add_fields(const OcelObject& object, const Named& fields, Attributes& to) const {
    for (const auto& [key, name] : fields)
      for (const auto& attribute : object.attributes)
        if (attribute.key == key && ocel_values::present(attribute.value)) {
          if (auto converted = convert_(object, attribute)) {
            converted->key = name;
            to.push_back(std::move(*converted));
          }
          break;
        }
  }

  const Ocel& log_;
  Convert convert_;
  std::vector<std::string_view> types_;
  std::unordered_map<std::string_view, std::uint32_t> type_index_;
  std::vector<std::uint32_t> type_of_;  // by row of the objects
  std::vector<OnCases> on_cases_;
  std::vector<OnEvents> on_events_;
  std::vector<Number> numbers_;
  std::vector<List> lists_;
  bool has_resource_ = false;
};

}  // namespace minera::ocel_related
