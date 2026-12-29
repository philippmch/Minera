#include "minera/ocel_xml.hpp"

#include "ocel_frame_types.hpp"
#include "ocel_ids.hpp"
#include "ocel_rows.hpp"
#include "ocel_reader_index.hpp"
#include "ocel_xml_times.hpp"
#include "parallel_parts.hpp"
#include "python_float_text.hpp"
#include "xml_pull_parser.hpp"

#include <algorithm>
#include <cctype>
#include <charconv>
#include <cmath>
#include <deque>
#include <fstream>
#include <iomanip>
#include <limits>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace minera {
namespace {

// The reference XML readers keep an object id listed twice as two object
// rows (with their own types and attributes) while typing every relation to
// it by the last listing, and their statistics, OC-DFG and flattening then
// disagree on its type (observed black-box); a native OCEL holds one object
// per id, so such a file is refused (declared).
// The OCEL 1.0 XML event date: the UTC instant with a "Z", which the
// reference writer appends to a naive time too (a naive OCEL CSV
// timestamp is written "2024-01-01T00:00:00Z", observed black-box on
// pm4py.write_ocel_xml).
std::string classic_xml_timestamp_text(std::string_view text) {
  auto out = ocel_frame::utc_timestamp_text(text, 'T', "Z");
  const auto parsed = parse_timestamp_exact(text);
  if (parsed && !parsed->timezone_aware) out += 'Z';
  return out;
}

// An attribute named "ocel:..." (an OCEL CSV column such as "ocel:foo" or
// "ocel:eid.1"): pm4py.write_ocel2_xml drops it, and pm4py.write_ocel_xml
// drops it from objects and writes it on the event itself without the
// prefix, outside "vmap" (observed black-box).
bool reserved_name(std::string_view key) { return key.starts_with("ocel:"); }

// The offset every event time of `log` shares, when it is not zero.
std::optional<std::int32_t> event_time_offset(const Ocel& log) {
  std::vector<std::string_view> texts;
  texts.reserve(log.events.size());
  for (const auto& event : log.events) texts.emplace_back(event.timestamp);
  return ocel_frame::shared_nonzero_offset(texts);
}

[[noreturn]] void throw_repeated_xml_object(const std::string& id, const std::string& first,
                                            const std::string& last) {
  throw std::invalid_argument(
      "invalid or duplicate OCEL XML object: id " + id + " is listed twice (types " + first +
      " and " + last + "); pm4py keeps both object rows and types its relations by the last "
      "one, which a native OCEL cannot hold");
}

struct Node {
  std::string name;
  std::vector<std::pair<std::string, std::string>> attrs;
  std::vector<Node> children;
  std::string text;
};

std::string_view local(std::string_view n) {
  const auto p = n.find_last_of(':');
  return p == std::string_view::npos ? n : n.substr(p + 1);
}
const std::string* attr(const Node& n, std::string_view key) {
  for (const auto& [k, v] : n.attrs) if (local(k) == key) return &v;
  return nullptr;
}
std::string attr_or(const Node& n, std::string_view key, std::string fallback = {}) {
  if (const auto* v = attr(n, key)) return *v;
  return fallback;
}

Node parse_tree(std::string_view xml) {
  // Coalesced character data keeps whitespace-only and CDATA text: OCEL 2.0
  // carries attribute values as element text, and the reference keeps a value
  // such as "  " as is. Only leaf value nodes read their text, so the
  // indentation this adds to container nodes is never used.
  detail::XmlPullParser parser(xml, true, true);
  Node root;
  std::vector<Node*> stack;
  while (true) {
    auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput) break;
    if (token.kind == detail::XmlPullParser::Kind::ProcessingInstruction) continue;
    if (token.kind == detail::XmlPullParser::Kind::CharacterData) {
      if (!stack.empty()) stack.back()->text += token.text;
      continue;
    }
    if (token.kind == detail::XmlPullParser::Kind::StartElement) {
      Node n{token.name, std::move(token.attributes), {}, {}};
      if (stack.empty()) {
        if (!root.name.empty()) throw std::invalid_argument("OCEL XML has multiple roots");
        root = std::move(n);
        if (!token.self_closing) stack.push_back(&root);
      } else {
        stack.back()->children.push_back(std::move(n));
        if (!token.self_closing) stack.push_back(&stack.back()->children.back());
      }
      continue;
    }
    if (stack.empty() || local(stack.back()->name) != local(token.name))
      throw std::invalid_argument("OCEL XML has mismatched closing tag");
    stack.pop_back();
  }
  if (root.name.empty() || !stack.empty()) throw std::invalid_argument("OCEL XML is incomplete");
  return root;
}

const Node* child(const Node& n, std::string_view name) {
  for (const auto& c : n.children) if (local(c.name) == name) return &c;
  return nullptr;
}
std::vector<const Node*> children(const Node& n, std::string_view name) {
  std::vector<const Node*> out;
  for (const auto& c : n.children) if (local(c.name) == name) out.push_back(&c);
  return out;
}

// Python's float()/int() and the reference's date parser accept text with
// surrounding whitespace (a pretty-printed "<attribute>\n  4.5\n</attribute>"),
// so typed values are read without it; strings keep theirs.
std::string strip_xml_space(std::string value) {
  constexpr std::string_view space = " \t\n\r\v\f";
  const auto first = value.find_first_not_of(space);
  if (first == std::string::npos) return {};
  return value.substr(first, value.find_last_not_of(space) - first + 1);
}

OcelValue value_node(const Node& n, bool reject_lists) {
  const auto name = local(n.name);
  std::string value = attr_or(n, "value", n.text);
  if (name == "boolean" || name == "bool" || name == "int" || name == "integer" ||
      name == "long" || name == "float" || name == "double" || name == "number" ||
      name == "date" || name == "timestamp")
    value = strip_xml_space(std::move(value));
  if (name == "attribute") {
    const auto type = attr_or(n, "type", "string");
    // A date keeps its text as written: read_ocel2_xml hands it to
    // fromisoformat, which refuses surrounding white space, and then to
    // dateutil (" 2024-02-01" is a naive midnight there, not the ISO date
    // stamped UTC); convert_ocel_date_attributes does the same.
    if (type == "date" || type == "timestamp" || type == "string") return value;
    Node typed = n;
    typed.name = type;
    return value_node(typed, reject_lists);
  }
  if (name == "null") return nullptr;
  if (name == "boolean" || name == "bool") {
    if (value == "true" || value == "1" || value == "TRUE" || value == "True") return true;
    if (value == "false" || value == "0" || value == "FALSE" || value == "False") return false;
    throw std::invalid_argument("invalid OCEL XML boolean value");
  }
  if (name == "int" || name == "integer" || name == "long") {
    std::int64_t i = 0; const auto r = std::from_chars(value.data(), value.data() + value.size(), i);
    if (r.ec != std::errc() || r.ptr != value.data() + value.size()) throw std::invalid_argument("invalid OCEL XML integer value");
    return i;
  }
  if (name == "float" || name == "double" || name == "number") {
    char* end = nullptr; const double d = std::strtod(value.c_str(), &end);
    if (value.empty() || end != value.c_str() + value.size() || !std::isfinite(d)) throw std::invalid_argument("invalid OCEL XML floating value");
    return d;
  }
  if (name == "list" || name == "array") {
    if (reject_lists) throw std::invalid_argument("OCEL XML list values are unsupported");
    std::string joined; bool first = true;
    for (const auto& c : n.children) {
      if (local(c.name) == "string" || local(c.name) == "int" || local(c.name) == "float" || local(c.name) == "boolean") {
        if (!first) joined += ","; first = false;
        const auto v = value_node(c, false);
        if (const auto* s = std::get_if<std::string>(&v)) joined += *s;
        else if (const auto* i = std::get_if<std::int64_t>(&v)) joined += std::to_string(*i);
        else if (const auto* d = std::get_if<double>(&v)) { std::ostringstream o; o << std::setprecision(std::numeric_limits<double>::max_digits10) << *d; joined += o.str(); }
        else if (const auto* b = std::get_if<bool>(&v)) joined += (*b ? "true" : "false");
      }
    }
    return joined;
  }
  return value;
}

void append_values(const Node& n, std::vector<OcelAttribute>& out, bool reject_lists) {
  for (const auto& c : n.children) {
    const auto name = local(c.name);
    if (name == "string" || name == "int" || name == "integer" || name == "long" || name == "float" || name == "double" || name == "number" || name == "boolean" || name == "bool" || name == "null" || name == "date" || name == "timestamp" || name == "list" || name == "array") {
      std::string key = attr_or(c, "key", attr_or(c, "name"));
      if (key.empty()) continue;
      out.push_back({std::move(key), value_node(c, reject_lists)});
    } else if (name == "attributes" || name == "vmap" || name == "ovmap") {
      append_values(c, out, reject_lists);
    } else if (name == "attribute") {
      const std::string key = attr_or(c, "name", attr_or(c, "key"));
      if (key.empty()) continue;
      out.push_back({key, value_node(c, reject_lists)});
    }
  }
}

bool is_value_node_name(std::string_view name) {
  return name == "string" || name == "int" || name == "integer" ||
         name == "long" || name == "float" || name == "double" ||
         name == "number" || name == "boolean" || name == "bool" ||
         name == "null" || name == "date" || name == "timestamp" ||
         name == "id" || name == "list" || name == "array" ||
         name == "attribute";
}

std::string keyed_value(const Node& n, std::string_view wanted) {
  for (const auto& c : n.children) {
    if (!is_value_node_name(local(c.name))) continue;
    const auto key = attr_or(c, "key", attr_or(c, "name"));
    if (key == wanted) return attr_or(c, "value", c.text);
  }
  return {};
}

// `dated` (when given) receives the index in `out` of each value read from a
// <date> or <timestamp> element.
void append_values_filtered(const Node& n, std::vector<OcelAttribute>& out,
                            bool reject_lists,
                            const std::unordered_set<std::string>& excluded,
                            std::vector<std::size_t>* dated = nullptr,
                            bool lists_only = false) {
  for (const auto& c : n.children) {
    const auto name = local(c.name);
    const auto key = attr_or(c, "key", attr_or(c, "name"));
    if (name == "omap" ||
        ((name == "list" || name == "array") && key == "omap")) {
      continue;
    }
    if (name == "attributes" || name == "vmap" || name == "ovmap" ||
        ((name == "list" || name == "array") &&
         (key == "vmap" || key == "ovmap"))) {
      append_values_filtered(c, out, reject_lists,
                             std::unordered_set<std::string>{}, dated);
      continue;
    }
    if (!is_value_node_name(name) || lists_only) continue;
    if (key.empty() || excluded.count(key)) continue;
    if (dated != nullptr && (name == "date" || name == "timestamp")) dated->push_back(out.size());
    out.push_back({key, value_node(c, reject_lists)});
  }
}

// The keys of <date> (and <timestamp>) values append_values_filtered reads
// from `n`: pm4py.read_ocel_xml converts them, so they are catalogued as
// dates (the reference frame column is datetime64).
void collect_date_keys(const Node& n, OcelTypeSchema& schema,
                       const std::unordered_set<std::string>& excluded,
                       bool lists_only = false) {
  for (const auto& c : n.children) {
    const auto name = local(c.name);
    const auto key = attr_or(c, "key", attr_or(c, "name"));
    if (name == "omap" || ((name == "list" || name == "array") && key == "omap")) continue;
    if (name == "attributes" || name == "vmap" || name == "ovmap" ||
        ((name == "list" || name == "array") && (key == "vmap" || key == "ovmap"))) {
      collect_date_keys(c, schema, {});
      continue;
    }
    if (lists_only || (name != "date" && name != "timestamp") || key.empty() || excluded.count(key)) continue;
    schema[key] = "date";
  }
}

void append_classic_relations(const Node& omap, std::string_view event_id,
                              const std::unordered_map<std::string, std::string>& types,
                              Ocel& log) {
  // read_ocel_xml relates an event to an object once, where its omap first
  // lists it (observed black-box); the former dialect's relationship
  // elements, which carry qualifiers, keep every listing.
  std::unordered_set<std::string> listed;
  for (const auto& rel : omap.children) {
    const auto name = local(rel.name);
    const std::string key = attr_or(rel, "key", attr_or(rel, "name"));
    if (name != "object" && name != "relationship" &&
        !(is_value_node_name(name) && key == "object-id")) {
      continue;
    }
    const std::string oid = attr_or(rel, "object-id",
                                    attr_or(rel, "objectId",
                                            attr_or(rel, "id",
                                                    key == "object-id"
                                                        ? attr_or(rel, "value", rel.text)
                                                        : std::string{})));
    // An empty id is an id: a relation to a listed object with an empty id
    // goes with that object, one to no listed object raises.
    if (!types.count(oid)) throw std::invalid_argument("OCEL XML relation references unknown object");
    if (is_value_node_name(name) && key == "object-id" && !listed.insert(oid).second) continue;
    log.relations.push_back({std::string(event_id), oid, attr_or(rel, "qualifier")});
  }
}

// lxml's element.get: the attribute named exactly `key` (a prefixed one is
// another attribute).
const std::string* exact_attr(const Node& n, std::string_view key) {
  for (const auto& [k, v] : n.attrs) if (k == key) return &v;
  return nullptr;
}

// read_ocel_xml reads a reference-shaped event's relations from every child
// keyed "omap" (whatever its tag): each element in it names an object by its
// value attribute, whatever its tag or key; one without a value, or naming no
// listed object, raises. An event relates to an object once, where it is
// first listed, with the qualifier attribute of its last listing ("" when
// that one has none).
// Observed black-box, round EC. Round EP: the raise is the object map's
// KeyError on the first such element in document order (events in file
// order, dropped ones too), naming the value as written (`KeyError: 'x1'`,
// `KeyError: ''`) or None for an element without a value (a nested list
// too).
// `types` answers whether an object is listed (count).
template <class Types>
void append_reference_omap(const Node& event, std::string_view event_id, const Types& types, Ocel& log) {
  std::unordered_map<std::string, std::size_t> listed;
  for (const auto& omap : event.children) {
    if (const auto* key = exact_attr(omap, "key"); key == nullptr || *key != "omap") continue;
    for (const auto& rel : omap.children) {
      const auto* oid = exact_attr(rel, "value");
      if (oid == nullptr) throw std::invalid_argument("KeyError: None");
      if (!types.count(*oid))
        throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(*oid));
      const auto* qualifier = exact_attr(rel, "qualifier");
      std::string text = qualifier ? *qualifier : std::string{};
      const auto [at, fresh] = listed.emplace(*oid, log.relations.size());
      if (fresh)
        log.relations.push_back({std::string(event_id), *oid, std::move(text)});
      else
        log.relations[at->second].qualifier = std::move(text);
    }
  }
}

// How read_ocel_xml reads a keyed value of a reference-shaped event or object
// (its time, a vmap or ovmap entry), by the element's tag: one naming "float"
// in any case is float(value), else one naming "date" is fromisoformat(value)
// stamped UTC, else the value attribute's text, "None" without one (an <int>
// or <boolean> stays a text, so does a nested list). Observed black-box,
// round ED.
enum class ReferenceValueKind { kText, kFloat, kDate };
ReferenceValueKind reference_value_kind(const Node& n) {
  std::string tag(local(n.name));
  for (auto& ch : tag) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  if (tag.find("float") != std::string::npos) return ReferenceValueKind::kFloat;
  if (tag.find("date") != std::string::npos) return ReferenceValueKind::kDate;
  return ReferenceValueKind::kText;
}
double reference_float(const Node& n) {
  const auto* value = exact_attr(n, "value");
  if (value == nullptr)
    throw std::invalid_argument("float() argument must be a string or a real number, not 'NoneType'");
  if (const auto parsed = detail::parse_python_float_text(*value)) return *parsed;
  throw std::invalid_argument("could not convert string to float: " + ocel_frame::python_str_repr(*value));
}
const std::string& reference_date_text(const Node& n) {
  const auto* value = exact_attr(n, "value");
  if (value == nullptr) throw std::invalid_argument("'NoneType' object has no attribute 'endswith'");
  return *value;
}
std::string reference_text(const Node& n) {
  const auto* value = exact_attr(n, "value");
  return value != nullptr ? *value : std::string("None");
}
OcelValue reference_value(const Node& n, bool change = false) {
  switch (reference_value_kind(n)) {
    case ReferenceValueKind::kFloat:
      return reference_float(n);
    case ReferenceValueKind::kDate: {
      OcelValue value = reference_date_text(n);
      convert_ocel_date_value(value, OcelTimestampReader::kIsoFormat, change);
      return value;
    }
    case ReferenceValueKind::kText:
      break;
  }
  return reference_text(n);
}

// An id, activity or type child's value as read_ocel_xml takes it: the value
// attribute as written, whatever the tag (a <float key="id" value="7"/> is
// "7"); none is None, which drops the event or object (native: empty).
std::string reference_name(const Node& n) {
  const auto* value = exact_attr(n, "value");
  return value != nullptr ? *value : std::string{};
}

bool reference_shaped_event(const Node& n) { return attr_or(n, "id", attr_or(n, "event-id")).empty(); }
bool reference_shaped_object(const Node& n) { return attr_or(n, "id", attr_or(n, "object-id")).empty(); }

// An object's ovmap entry whose key the object already holds (ocel:oid and
// ocel:type from the start, an earlier entry's key, a second keyless entry)
// is an object change at its `timestamp` attribute, which read_ocel_xml reads
// as it reads a date (none raises AttributeError). Observed black-box,
// round ED.
std::string reference_change_time(const Node& entry) {
  const auto* time = exact_attr(entry, "timestamp");
  if (time == nullptr) throw std::invalid_argument("'NoneType' object has no attribute 'endswith'");
  OcelValue checked = *time;
  convert_ocel_date_value(checked, OcelTimestampReader::kIsoFormat, true);
  return *time;
}

// read_ocel_xml reads each keyed value as it walks the file, so the first one
// float() or fromisoformat refuses raises, in document order (an event's time
// and vmap, an object's ovmap with each change's time after its value).
// Relations are resolved after the walk. Observed black-box, round ED.
void check_reference_values(const Node& root) {
  for (const auto& container : root.children) {
    const auto name = local(container.name);
    const bool events = name == "events";
    if (!events && name != "objects") continue;
    for (const auto& element : container.children) {
      if (events ? !reference_shaped_event(element) : !reference_shaped_object(element)) continue;
      std::vector<const Node*> entries;
      for (const auto& c : element.children) {
        const auto* key = exact_attr(c, "key");
        if (key == nullptr) continue;
        if (events && *key == "timestamp") {
          (void)reference_value(c);
        } else if (*key == (events ? "vmap" : "ovmap")) {
          for (const auto& entry : c.children) {
            (void)reference_value(entry, !events);
            entries.push_back(&entry);
          }
        }
      }
      // An object's change times are read after all of its values.
      if (events) continue;
      std::unordered_set<std::string> held{"ocel:oid", "ocel:type"};
      bool keyless = false;
      for (const auto* entry : entries) {
        const auto* entry_key = exact_attr(*entry, "key");
        const bool repeated = entry_key == nullptr ? std::exchange(keyless, true)
                                                   : !held.insert(*entry_key).second;
        if (repeated) (void)reference_change_time(*entry);
      }
    }
  }
}

// The vmap or ovmap entries of a reference-shaped event or object: every
// child's elements, each under its key whatever its tag, the last value of a
// repeated key at its first position. A keyless entry (a NaN column, which
// the reference's writers and attribute listings then fail on) is dropped
// (declared).
struct ReferenceAttributes {
  std::vector<OcelAttribute> values;
  std::unordered_map<std::string, std::size_t> at;
  std::unordered_set<std::string> dated;
  void read(const Node& list, bool reject_lists) {
    for (const auto& entry : list.children) {
      const auto* key = exact_attr(entry, "key");
      const auto entry_name = local(entry.name);
      if (reject_lists && (entry_name == "list" || entry_name == "array"))
        throw std::invalid_argument("OCEL XML list values are unsupported");
      if (key == nullptr) continue;
      auto value = reference_value(entry);
      const bool date = reference_value_kind(entry) == ReferenceValueKind::kDate;
      if (date) dated.insert(*key);
      else dated.erase(*key);
      // Round EZ: a text kept as such, marked until the catalog is known
      // (see mark_classic_xml_texts).
      const bool text = !date && std::holds_alternative<std::string>(value);
      const auto [found, fresh] = at.emplace(*key, values.size());
      if (fresh) {
        values.push_back({*key, std::move(value), text});
      } else {
        values[found->second].value = std::move(value);
        values[found->second].text = text;
      }
    }
  }
};

// read_ocel_xml's reading of an object whose id is a keyed child: children
// count by their key attribute whatever their tag ("id", "type" and every
// "ovmap"; "object-id", "object-type" or a name= attribute are no keys), the
// last of a repeated "id" or "type" wins. An ovmap entry keeps its first
// value; a later one under the same key is an object change at its
// timestamp attribute (see reference_change_time), in file order. A change
// of "ocel:oid" or "ocel:type" goes into the change frame's own column (an
// "ocel:oid" change's row names the object its value names), so the row
// survives the reference's filtering only when that object does: such a
// change is set aside in `held` (the object its row names) and refused after
// the filtering when it survives (declared). Keyless entries are dropped
// (declared, as for events). Observed black-box, round ED.
struct HeldColumnChange {
  std::string object_id, key;
};

void read_reference_object(const Node& on, Ocel& log, bool reject_lists,
                           std::unordered_map<std::string, std::string>& types,
                           std::vector<HeldColumnChange>& held_changes,
                           std::vector<std::string>& change_keys) {
  bool has_id = false;
  std::string id, type;
  std::vector<OcelAttribute> attributes;
  std::unordered_set<std::string> held{"ocel:oid", "ocel:type"};
  std::unordered_set<std::string> dated;
  struct Change { std::string time, field; OcelValue value; bool text; };
  std::vector<Change> changes;
  std::vector<std::size_t> pending_type_changes;
  for (const auto& c : on.children) {
    const auto* key = exact_attr(c, "key");
    if (key == nullptr) continue;
    if (*key == "id") {
      id = reference_name(c);
      has_id = exact_attr(c, "value") != nullptr;
    } else if (*key == "type") {
      type = reference_name(c);
    } else if (*key == "ovmap") {
      for (const auto& entry : c.children) {
        const auto entry_name = local(entry.name);
        if (reject_lists && (entry_name == "list" || entry_name == "array"))
          throw std::invalid_argument("OCEL XML list values are unsupported");
        const auto* entry_key = exact_attr(entry, "key");
        if (entry_key == nullptr) continue;
        if (held.insert(*entry_key).second) {
          const bool date = reference_value_kind(entry) == ReferenceValueKind::kDate;
          if (date) dated.insert(*entry_key);
          auto value = reference_value(entry);
          // Round EZ: see mark_classic_xml_texts.
          const bool text = !date && std::holds_alternative<std::string>(value);
          attributes.push_back({*entry_key, std::move(value), text});
          continue;
        }
        change_keys.push_back(*entry_key);
        if (*entry_key == "ocel:oid" || *entry_key == "ocel:type") {
          (void)reference_change_time(entry);
          auto value = reference_value(entry, true);
          // The row names the object it changes, or for "ocel:oid" the
          // object its value names (none for a float or a date).
          if (*entry_key == "ocel:type") {
            held_changes.push_back({std::string{}, *entry_key});
            pending_type_changes.push_back(held_changes.size() - 1);
          } else if (const auto* text = std::get_if<std::string>(&value)) {
            held_changes.push_back({*text, *entry_key});
          }
          continue;
        }
        // Round FA: a change's element is typed as a first one's (see
        // OcelObjectChange::text).
        auto time = reference_change_time(entry);
        const bool date = reference_value_kind(entry) == ReferenceValueKind::kDate;
        auto value = reference_value(entry, true);
        const bool text = !date && std::holds_alternative<std::string>(value);
        changes.push_back({std::move(time), *entry_key, std::move(value), text});
      }
    }
  }
  // An object without an id is dropped and names no relation target (the
  // reference's None is no "None" and no ""); an empty id or type is
  // dropped too, after relations to it are read.
  if (has_id) {
    if (const auto [it, added] = types.emplace(id, type); !added && !id.empty())
      throw_repeated_xml_object(id, it->second, type);
  }
  auto& schema = log.object_type_attributes[type];
  for (const auto& key : dated) schema[key] = "date";
  if (!has_id) id.clear();
  for (const auto index : pending_type_changes) held_changes[index].object_id = id;
  for (auto& change : changes)
    log.object_changes.push_back({id, type, std::move(change.time), std::move(change.field), std::move(change.value),
                                  OcelRawTime::kNone, {}, change.text});
  log.objects.push_back({std::move(id), std::move(type), std::move(attributes)});
}

// A vmap entry keyed "ocel:eid", "ocel:activity" or "ocel:timestamp" sets
// that events-frame cell while the relations frame keeps the event's own
// value (observed black-box). Round EG: an entry equal to the event's own
// value changes nothing (a date the same instant); an empty or missing id or
// activity, or an id that is no str or that no relation names, drops the row
// from the events frame, so its relations go too while the objects they name
// stay, as in classic JSON's filtering (round EE). Any other such entry
// whose row remains (an activity or time a native OCEL cannot hold beside
// the relations frame's, an id naming another event's rows), and a time
// that is no date even on a dropped row (it changes the frame's time column),
// is refused after the filtering (declared).
struct XmlFrameOverride {
  std::string event_id;                 // the event's own id
  std::optional<std::string> frame_id;  // a str id other than the own one
  bool drop = false;                    // the events-frame row is dropped
  std::string held;                     // what a native OCEL cannot hold if the row remains
  bool column = false;                  // refused whenever an event remains
};

// read_ocel_xml's reading of an event whose id is a keyed child: "id",
// "activity", "timestamp", every "omap" and every "vmap" by key whatever the
// tag ("type", "time" or "event-id" are no keys), the last of a repeated key
// winning. The time is a typed value (see sort_ocel_xml_events); none is a
// missing time. A vmap entry keyed "ocel:eid", "ocel:activity" or
// "ocel:timestamp" overrides that events-frame column while the relations
// frame keeps the event's own (observed black-box), which a native OCEL
// cannot hold: such a file is refused (declared).
template <class Types>
void read_reference_event(const Node& en, Ocel& log, bool reject_lists, const Types& types,
                          std::vector<OcelXmlTime>& times,
                          std::vector<XmlFrameOverride>& overrides) {
  std::string id, activity;
  const Node* time = nullptr;
  ReferenceAttributes attributes;
  for (const auto& c : en.children) {
    const auto* key = exact_attr(c, "key");
    if (key == nullptr) continue;
    if (*key == "id") id = reference_name(c);
    else if (*key == "activity") activity = reference_name(c);
    else if (*key == "timestamp") time = &c;
    else if (*key == "vmap") attributes.read(c, reject_lists);
  }
  XmlFrameOverride frame;
  bool overridden = false;
  const auto hold = [&](const std::string& key) {
    if (frame.held.empty())
      frame.held = "OCEL XML event vmap entry " + key +
                   ": pm4py puts it in the events frame and keeps the event's own value in the "
                   "relations frame, which a native OCEL cannot hold";
  };
  for (const auto& attribute : attributes.values) {
    const auto* text = std::get_if<std::string>(&attribute.value);
    const auto* real = std::get_if<double>(&attribute.value);
    if (attribute.key == "ocel:eid") {
      overridden = true;
      if (text == nullptr || text->empty()) frame.drop = true;
      else if (*text != id) frame.frame_id = *text;
    } else if (attribute.key == "ocel:activity") {
      overridden = true;
      if ((text != nullptr && text->empty()) || (real != nullptr && std::isnan(*real))) frame.drop = true;
      else if (text == nullptr || *text != activity) hold(attribute.key);
    } else if (attribute.key == "ocel:timestamp") {
      overridden = true;
      bool same = false;
      if (attributes.dated.count(attribute.key) && text != nullptr && time != nullptr &&
          reference_value_kind(*time) == ReferenceValueKind::kDate)
        same = reference_value(*time) == attribute.value;
      if (!attributes.dated.count(attribute.key)) {
        frame.column = true;
        hold(attribute.key);
      } else if (!same) {
        hold(attribute.key);
      }
    }
  }
  std::erase_if(attributes.values, [](const OcelAttribute& attribute) {
    return attribute.key == "ocel:eid" || attribute.key == "ocel:activity" || attribute.key == "ocel:timestamp";
  });
  for (const auto* key : {"ocel:eid", "ocel:activity", "ocel:timestamp"}) attributes.dated.erase(key);
  if (overridden) {
    frame.event_id = id;
    overrides.push_back(std::move(frame));
  }
  OcelXmlTime typed;
  std::string text;
  if (time == nullptr) {
    typed.kind = OcelXmlTime::Kind::kMissing;
  } else {
    switch (reference_value_kind(*time)) {
      case ReferenceValueKind::kFloat:
        typed.kind = OcelXmlTime::Kind::kFloat;
        typed.real = reference_float(*time);
        break;
      case ReferenceValueKind::kDate:
        typed.kind = OcelXmlTime::Kind::kDate;
        text = reference_date_text(*time);
        break;
      case ReferenceValueKind::kText:
        typed.kind = OcelXmlTime::Kind::kText;
        text = reference_text(*time);
        break;
    }
  }
  auto& schema = log.event_type_attributes[activity];
  for (const auto& key : attributes.dated) schema[key] = "date";
  log.events.push_back({id, activity, std::move(text), std::move(attributes.values)});
  times.push_back(typed);
  append_reference_omap(en, log.events.back().id, types, log);
}

using StandardXmlAttributeTypes =
    std::map<std::string, std::map<std::string, std::string>>;

// Declared attribute names whose entry has no type attribute: read_ocel2_xml
// keeps None as their type and raises "argument of type 'NoneType' is not
// iterable" when it reads a value under one (round EJ, observed black-box).
using StandardXmlUntypedNames = std::map<std::string, std::set<std::string>>;

// One <object-types> or <event-types> section, read where the walk meets it
// (round EJ: read_ocel2_xml reads the file's sections in document order, so
// values listed before the table are read without declared types).
void parse_standard_xml_type_table(
    const Node& container, std::string_view type_name, StandardXmlAttributeTypes& result,
    StandardXmlUntypedNames& untyped) {
  for (const auto* descriptor : children(container, type_name)) {
    // read_ocel2_xml takes a type listed twice from its last listing and
    // an attribute listed twice from its last entry; an empty type name is
    // no error (its events or objects are dropped), observed black-box.
    // Values under an empty attribute name are skipped, so is its entry.
    const auto name = attr_or(*descriptor, "name");
    std::map<std::string, std::string> attributes;
    std::set<std::string> untyped_names;
    if (const auto* attribute_container = child(*descriptor, "attributes")) {
      for (const auto* attribute : children(*attribute_container, "attribute")) {
        // Round EJ: the name attribute alone (an empty one is a name; none
        // declares None, which only a keyless value could use).
        const auto* named = attr(*attribute, "name");
        if (named == nullptr) continue;
        const auto& attribute_name = *named;
        const auto* declared = attr(*attribute, "type");
        if (declared == nullptr) {
          untyped_names.insert(attribute_name);
          attributes.insert_or_assign(attribute_name, "string");
          continue;
        }
        untyped_names.erase(attribute_name);
        if (declared->empty()) attributes.erase(attribute_name);
        else attributes.insert_or_assign(attribute_name, *declared);
      }
    }
    result.insert_or_assign(name, std::move(attributes));
    untyped.insert_or_assign(name, std::move(untyped_names));
  }
}

// read_ocel2_xml's reading of a value element's text (round EJ, observed
// black-box): a declared type naming "date" is dateutil's (the text stays,
// convert_ocel_date_attributes converts it), one naming "float" is float()'s,
// anything else (integer, boolean, double, ...) and an undeclared name keep
// the text as written; no text is None ("None" as a text, an error for a
// date or float). Native files name each value's type and keep their own
// reading.
OcelValue standard_xml_value(const Node& node, const std::string* declared_type,
                             bool reject_lists, bool untyped = false) {
  if (attr(node, "type") != nullptr) return value_node(node, reject_lists);
  if (attr(node, "value") != nullptr) {
    if (declared_type == nullptr) return value_node(node, reject_lists);
    Node typed = node;
    typed.attrs.emplace_back("type", *declared_type);
    return value_node(typed, reject_lists);
  }
  if (untyped) throw std::invalid_argument("argument of type 'NoneType' is not iterable");
  const bool none = node.text.empty() && node.children.empty();
  if (declared_type != nullptr && declared_type->find("date") != std::string::npos) {
    if (none) throw std::invalid_argument("Parser must be a string or character stream, not NoneType");
    check_ocel2_xml_date_text(node.text);
    return node.text;
  }
  if (declared_type != nullptr && declared_type->find("float") != std::string::npos) {
    if (none)
      throw std::invalid_argument("float() argument must be a string or a real number, not 'NoneType'");
    if (const auto parsed = detail::parse_python_float_text(node.text)) return *parsed;
    throw std::invalid_argument("could not convert string to float: " + ocel_frame::python_str_repr(node.text));
  }
  if (none) return std::string("None");
  return node.text;
}

// Returns the typed times of the events, in file order, for
// sort_ocel_xml_events (a former-dialect event's time is a date).
// Round EZ: read_ocel_xml types each element (observed black-box): a
// <date> becomes a datetime, any other tag keeps its text, so a timestamp
// text under a key a <date> of the same type makes a date stays a str in
// pm4py's frame. The readers above mark every text value; once the
// catalogs are complete, a mark stays where it changes the reading (a
// date-declared key, a timestamp text; see OcelAttribute::text).
void mark_classic_xml_texts(Ocel& log) {
  for (auto& event : log.events)
    for (auto& attribute : event.attributes)
      if (attribute.text)
        attribute.text = ocel_frame::reference_date_value(log.event_type_attributes, event.activity, attribute.key,
                                                          attribute.value);
  for (auto& object : log.objects)
    for (auto& attribute : object.attributes)
      if (attribute.text)
        attribute.text = ocel_frame::reference_date_value(log.object_type_attributes, object.type, attribute.key,
                                                          attribute.value);
  // Round FA: so do the changes' (OcelObjectChange::text).
  for (auto& change : log.object_changes)
    if (change.text)
      change.text = ocel_frame::reference_date_value(log.object_type_attributes, change.object_type, change.field,
                                                     change.value);
}

// Round FA: read_ocel_xml builds its changes frame from records of an object
// id, type, the changed key's value, "ocel:timestamp" and "ocel:field" (a
// change of ocel:oid or ocel:type writes the own column), so its time column
// follows the first change's key and its field column the time (observed
// black-box: write_ocel2_sqlite's type tables put ocel_time before
// ocel_changed_field, bank c2/c61). `change_keys` are the changed keys in
// file order (OcelFrameHint, as for OCEL 2.0 JSON in ocel.cpp).
void hint_classic_xml_change_frame(Ocel& log, const std::vector<std::string>& change_keys) {
  if (change_keys.empty()) return;
  std::vector<std::string> order;
  const auto add = [&](const std::string& key) {
    if (key == "ocel:oid" || key == "ocel:type") return;
    if (std::find(order.begin(), order.end(), key) == order.end()) order.push_back(key);
  };
  for (const auto& key : change_keys) {
    add(key);
    add(ocel_frame::kChangeTimeColumn);
    add(ocel_frame::kChangeFieldColumn);
  }
  auto& hint = log.change_frame_hint;
  hint.columns.clear();
  for (std::size_t at = 0; at < order.size(); ++at) {
    if (order[at] == ocel_frame::kChangeTimeColumn) hint.time_at = at;
    else if (order[at] == ocel_frame::kChangeFieldColumn) hint.field_at = at;
    else hint.columns.push_back(order[at]);
  }
}

std::vector<OcelXmlTime> parse_classic(const Node& root, Ocel& log, bool reject_lists,
                                       std::vector<HeldColumnChange>& held_changes,
                                       std::vector<XmlFrameOverride>& overrides,
                                       std::vector<std::string>& change_keys) {
  check_reference_values(root);
  std::unordered_map<std::string, std::string> types;
  for (const auto* objects : children(root, "objects")) {
    for (const auto& element : objects->children) {
      const auto* on = &element;
      // read_ocel_xml reads every child of <objects> as an object.
      if (reference_shaped_object(*on)) {
        read_reference_object(*on, log, reject_lists, types, held_changes, change_keys);
        continue;
      }
      if (local(on->name) != "object") continue;
      const std::string id = attr_or(*on, "id", attr_or(*on, "object-id"));
      const std::string type = attr_or(*on, "type", attr_or(*on, "object-type")).empty()
                                   ? (keyed_value(*on, "type").empty()
                                          ? keyed_value(*on, "object-type")
                                          : keyed_value(*on, "type"))
                                   : attr_or(*on, "type", attr_or(*on, "object-type"));
      // An empty type is no error: drop_empty_ocel_names drops the object
      // (observed black-box).
      if (const auto [it, added] = types.emplace(id, type); !added && !id.empty())
        throw_repeated_xml_object(id, it->second, type);
      OcelObject o{id, type, {}};
      // The former native dialect (id and type as XML attributes) keeps every
      // keyed child as an attribute.
      std::vector<std::size_t> dated;
      append_values_filtered(*on, o.attributes, reject_lists,
                             {"id", "object-id", "type", "object-type"}, &dated);
      for (const auto index : dated)
        convert_ocel_date_value(o.attributes[index].value, OcelTimestampReader::kIsoFormat);
      log.objects.push_back(std::move(o));
      collect_date_keys(*on, log.object_type_attributes[type],
                        {"id", "object-id", "type", "object-type"});
      for (const auto* links : children(*on, "o2o"))
        for (const auto* rel : children(*links, "relation")) {
          log.o2o.push_back({id, attr_or(*rel, "target-id",
                                        attr_or(*rel, "object-id",
                                                attr_or(*rel, "target"))),
                            attr_or(*rel, "qualifier")});
        }
    }
  }
  std::vector<OcelXmlTime> times;
  for (const auto* events : children(root, "events")) {
    for (const auto& element : events->children) {
      const auto* en = &element;
      // read_ocel_xml reads every child of <events> as an event.
      if (reference_shaped_event(*en)) {
        read_reference_event(*en, log, reject_lists, types, times, overrides);
        continue;
      }
      if (local(en->name) != "event") continue;
      const std::string id = attr_or(*en, "id", attr_or(*en, "event-id"));
      const std::string activity =
          attr_or(*en, "activity", attr_or(*en, "type")).empty()
              ? (keyed_value(*en, "activity").empty()
                     ? keyed_value(*en, "type")
                     : keyed_value(*en, "activity"))
              : attr_or(*en, "activity", attr_or(*en, "type"));
      const std::string timestamp =
          attr_or(*en, "timestamp", attr_or(*en, "time")).empty()
              ? (keyed_value(*en, "timestamp").empty()
                     ? keyed_value(*en, "time")
                     : keyed_value(*en, "timestamp"))
              : attr_or(*en, "timestamp", attr_or(*en, "time"));
      OcelEvent e{id, activity, timestamp, {}};
      // As in the OCEL 2.0 reader: no activity drops the event later, no
      // timestamp raises.
      if (e.timestamp.empty()) throw std::invalid_argument("invalid OCEL XML event");
      std::vector<std::size_t> dated;
      append_values_filtered(*en, e.attributes, reject_lists,
                             {"id", "event-id", "activity", "type", "timestamp", "time"}, &dated);
      for (const auto index : dated)
        convert_ocel_date_value(e.attributes[index].value, OcelTimestampReader::kIsoFormat);
      log.events.push_back(std::move(e));
      times.push_back({});
      collect_date_keys(*en, log.event_type_attributes[log.events.back().activity],
                        {"id", "event-id", "activity", "type", "timestamp", "time"});
      for (const auto& child_node : en->children) {
        const auto name = local(child_node.name);
        const auto key = attr_or(child_node, "key", attr_or(child_node, "name"));
        if (name == "omap" || (name == "list" && key == "omap"))
          append_classic_relations(child_node, log.events.back().id, types, log);
      }
    }
  }
  for (const auto* links : children(root, "o2o"))
    for (const auto* rel : children(*links, "relation")) {
      log.o2o.push_back({attr_or(*rel, "source-id", attr_or(*rel, "source")),
                        attr_or(*rel, "target-id", attr_or(*rel, "target")),
                        attr_or(*rel, "qualifier")});
    }
  for (const auto* links : children(root, "e2e"))
    for (const auto* rel : children(*links, "relation")) {
      log.e2e.push_back({attr_or(*rel, "source-id", attr_or(*rel, "source")),
                        attr_or(*rel, "target-id", attr_or(*rel, "target")),
                        attr_or(*rel, "qualifier")});
    }
  for (const auto* changes : children(root, "objectChanges"))
    for (const auto* cn : children(*changes, "change")) {
    OcelObjectChange c{attr_or(*cn, "object-id", attr_or(*cn, "objectId")), attr_or(*cn, "object-type", attr_or(*cn, "type")), attr_or(*cn, "timestamp", attr_or(*cn, "time")), attr_or(*cn, "field"), nullptr};
    if (c.object_type.empty() && types.count(c.object_id)) c.object_type = types[c.object_id];
    for (const auto& v : cn->children) if (local(v.name) != "field") {
      c.value = value_node(v, reject_lists);
      if (local(v.name) == "date" || local(v.name) == "timestamp")
        convert_ocel_date_value(c.value, OcelTimestampReader::kIsoFormat, true);
      break;
    }
    if (c.object_id.empty() || c.field.empty()) throw std::invalid_argument("invalid OCEL XML object change");
    log.object_changes.push_back(std::move(c));
    }
  // read_ocel_xml reads no <global> scope (observed black-box: a custom event
  // global and the written defaults both read as no globals), so the OCEL 1.0
  // writers then fill the event and object scopes with their defaults.
  return times;
}

// read_ocel2_xml reads every time and declared date value as it walks the
// file (round EB, observed black-box): objects and events in document order,
// an event's time before its attributes, an object attribute's value before
// its time, so the first unreadable text raises its dateutil error.

// The type tables read so far.
struct StandardTables {
  StandardXmlAttributeTypes object_types, event_types;
  StandardXmlUntypedNames object_untyped, event_untyped;
};

// What objects and events are read into: the whole log's, or those of a part
// of a large file (round OH).
struct StandardRows {
  Ocel log;
  // Round EJ: the names whose values were read under a "date" declaration,
  // and those read without one (a value met before its type table stays a
  // text in read_ocel2_xml, observed black-box).
  StandardXmlUntypedNames object_dates, object_texts, event_dates, event_texts;

  static void note(StandardXmlUntypedNames& dates, StandardXmlUntypedNames& texts, const std::string& owner,
                   const std::string& key, const std::string* declared) {
    if (declared != nullptr && declared->find("date") != std::string::npos) dates[owner].insert(key);
    else texts[owner].insert(key);
  }

  // Adds the rows of the part that follows.
  void append(StandardRows&& part) {
    const auto move_rows = [](auto& rows, auto& more) {
      rows.insert(rows.end(), std::make_move_iterator(more.begin()), std::make_move_iterator(more.end()));
      std::remove_reference_t<decltype(more)>().swap(more);
    };
    move_rows(log.objects, part.log.objects);
    move_rows(log.events, part.log.events);
    move_rows(log.relations, part.log.relations);
    move_rows(log.o2o, part.log.o2o);
    move_rows(log.object_changes, part.log.object_changes);
    for (const auto& [type, schema] : part.log.object_type_attributes) log.object_type_attributes.try_emplace(type);
    for (const auto& [type, schema] : part.log.event_type_attributes) log.event_type_attributes.try_emplace(type);
    const auto add_names = [](StandardXmlUntypedNames& names, StandardXmlUntypedNames& more) {
      for (auto& [owner, keys] : more) names[owner].merge(keys);
    };
    add_names(object_dates, part.object_dates);
    add_names(object_texts, part.object_texts);
    add_names(event_dates, part.event_dates);
    add_names(event_texts, part.event_texts);
  }
};

const std::string* declared_as(const StandardXmlAttributeTypes& table, const std::string& owner,
                               const std::string& key) {
  const auto found_owner = table.find(owner);
  if (found_owner == table.end()) return nullptr;
  const auto found = found_owner->second.find(key);
  return found == found_owner->second.end() ? nullptr : &found->second;
}

bool has_name(const StandardXmlUntypedNames& table, const std::string& owner, const std::string& key) {
  const auto found = table.find(owner);
  return found != table.end() && found->second.count(key) != 0;
}

struct StandardAttribute {
  std::string name;
  OcelValue value;
  bool has_time = false;
  std::string time;
};

void read_standard_object(const Node& on, const StandardTables& tables, StandardRows& rows, bool reject_lists) {
  auto& log = rows.log;
  const std::string id = attr_or(on, "id"), type = attr_or(on, "type");
  OcelObject o{id, type, {}};
  if (const auto* a = child(on, "attributes")) {
    // Grouped by name in first-appearance order, like the reference's
    // frame columns.
    std::vector<std::pair<std::string, std::vector<StandardAttribute>>> grouped;
    std::unordered_map<std::string, std::size_t> group_index;
    for (const auto& av : a->children) if (local(av.name) == "attribute") {
      // Round EJ: read_ocel2_xml takes the name attribute alone: an empty
      // name is a column, none a NaN-named one (keyless, declared:
      // skipped). Its value and time are still read.
      const auto* named = attr(av, "name");
      const std::string key = named != nullptr ? *named : std::string{};
      const auto* declared = declared_as(tables.object_types, type, key);
      StandardAttribute entry{key, named == nullptr
                                       ? standard_xml_value(av, nullptr, reject_lists)
                                       : standard_xml_value(av, declared, reject_lists,
                                                            has_name(tables.object_untyped, type, key))};
      if (named != nullptr) rows.note(rows.object_dates, rows.object_texts, type, key, declared);
      const auto* when = attr(av, "time");
      if (when == nullptr) throw std::invalid_argument("'NoneType' object has no attribute 'startswith'");
      if (*when != "0" && !when->starts_with("1970-01-01T00:00:00")) check_ocel2_xml_date_text(*when);
      entry.has_time = true;
      entry.time = *when;
      if (named == nullptr) continue;
      const auto [slot, added] = group_index.try_emplace(key, grouped.size());
      if (added) grouped.emplace_back(key, std::vector<StandardAttribute>{});
      grouped[slot->second].second.push_back(std::move(entry));
    }
    for (auto& [key, entries] : grouped) {
      if (entries.empty()) continue;
      o.attributes.push_back({key, entries.front().value});
      for (std::size_t i = 1; i < entries.size(); ++i)
        log.object_changes.push_back({id, type, entries[i].time, key,
                                       entries[i].value});
    }
  } else append_values(on, o.attributes, reject_lists);
  log.objects.push_back(std::move(o));
  log.object_type_attributes.try_emplace(type);
  for (const auto* rs : children(on, "relationships"))
    for (const auto* r : children(*rs, "relationship"))
      log.o2o.push_back({id, attr_or(*r, "object-id", attr_or(*r, "objectId")), attr_or(*r, "qualifier")});
  for (const auto* rs : children(on, "objects"))
    for (const auto* r : children(*rs, "relationship"))
      log.o2o.push_back({id, attr_or(*r, "object-id", attr_or(*r, "objectId")), attr_or(*r, "qualifier")});
}

// `read` tells whether an object has been read before the event.
template <class Read>
void read_standard_event(const Node& en, const StandardTables& tables, const Read& read, StandardRows& rows,
                         bool reject_lists) {
  auto& log = rows.log;
  OcelEvent e{attr_or(en, "id"), attr_or(en, "type", attr_or(en, "activity")), attr_or(en, "time", attr_or(en, "timestamp")), {}};
  // An event without id or type is dropped later (drop_empty_ocel_names);
  // one without time raises, as the reference's date reading does: its
  // dateutil parser on None (round EI, observed black-box), an empty
  // time as dateutil does on "".
  const auto* when = attr(en, "time") ? attr(en, "time") : attr(en, "timestamp");
  if (when == nullptr)
    throw std::invalid_argument("Parser must be a string or character stream, not NoneType");
  check_ocel2_xml_date_text(*when);
  if (const auto* a = child(en, "attributes")) {
    for (const auto& av : a->children) if (local(av.name) == "attribute") {
      const auto* named = attr(av, "name");
      if (named == nullptr) {
        // A keyless value (declared: skipped) is still read, untyped.
        (void)standard_xml_value(av, nullptr, reject_lists);
        continue;
      }
      const auto& key = *named;
      const auto* declared = declared_as(tables.event_types, e.activity, key);
      e.attributes.push_back({key, standard_xml_value(av, declared, reject_lists,
                                                       has_name(tables.event_untyped, e.activity, key))});
      rows.note(rows.event_dates, rows.event_texts, e.activity, key, declared);
    }
  }
  log.events.push_back(std::move(e));
  log.event_type_attributes.try_emplace(log.events.back().activity);
  // read_ocel2_xml drops a relation to an object it has not read yet
  // (and the event when it keeps none), observed black-box: an object
  // listed after the event, also in a later <objects> section, is not
  // related (round EJ).
  for (const auto* rs : children(en, "objects"))
    for (const auto* r : children(*rs, "relationship")) {
      auto object_id = attr_or(*r, "object-id", attr_or(*r, "objectId"));
      if (!read(object_id)) continue;
      log.relations.push_back({log.events.back().id, std::move(object_id), attr_or(*r, "qualifier")});
    }
}

// The type tables among the root's sections.
bool read_standard_table(const Node& section, StandardTables& tables) {
  const auto name = local(section.name);
  if (name == "object-types")
    parse_standard_xml_type_table(section, "object-type", tables.object_types, tables.object_untyped);
  else if (name == "event-types")
    parse_standard_xml_type_table(section, "event-type", tables.event_types, tables.event_untyped);
  else
    return false;
  return true;
}

// What is read once every section is.
Ocel finish_standard(const Node& root, StandardTables& tables, StandardRows& rows, bool reject_lists) {
  auto& log = rows.log;
  // Round EJ: read_ocel2_xml converts a type naming "date" (case-sensitive)
  // alone; "time", "Date", "timestamp", ... stay texts, which the catalog
  // records as "string" so later routes (writers, flattening) do not take
  // them for timestamps as the OCEL 2.0 JSON reader's would be.
  // A "date" declared after all of its values were read (a type table that
  // follows the objects or events) left them texts: the catalog says
  // "string" too. Values read both ways are a mixed column (declared).
  const auto as_read = [](std::map<std::string, std::string> attributes, const std::string& owner,
                          const StandardXmlUntypedNames& dates, const StandardXmlUntypedNames& texts) {
    for (auto& [key, type] : attributes) {
      if (type.find("date") != std::string::npos) {
        if (has_name(texts, owner, key) && !has_name(dates, owner, key)) type = "string";
        continue;
      }
      std::string lowered = type;
      for (auto& ch : lowered) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
      if (lowered.find("date") != std::string::npos || lowered.find("time") != std::string::npos) type = "string";
    }
    return attributes;
  };
  for (auto& [owner, attributes] : tables.object_types)
    log.object_type_attributes[owner] = as_read(attributes, owner, rows.object_dates, rows.object_texts);
  for (auto& [owner, attributes] : tables.event_types)
    log.event_type_attributes[owner] = as_read(attributes, owner, rows.event_dates, rows.event_texts);
  if (const auto* globals = child(root, "globals")) { std::vector<OcelAttribute> vals; append_values(*globals, vals, reject_lists); for (auto& a : vals) log.globals[a.key] = std::move(a.value); }
  for (const auto* links : children(root, "e2e"))
    for (const auto* rel : children(*links, "relationship")) {
      log.e2e.push_back({attr_or(*rel, "source-event-id", attr_or(*rel, "source-id")),
                        attr_or(*rel, "target-event-id", attr_or(*rel, "target-id")),
                        attr_or(*rel, "qualifier")});
    }
  return std::move(rows.log);
}

Ocel parse_standard(const Node& root, bool reject_lists) {
  std::unordered_map<std::string, std::string> types;
  StandardTables tables;
  StandardRows rows;
  // Round EJ: read_ocel2_xml walks the root's sections in document order and
  // reads each value where it meets it, so the first value it cannot read
  // raises: an object attribute's value (by its declared type), then its
  // time (none raises AttributeError, "0" and the 1970-01-01T00:00:00 base
  // entries stay texts, any other is dateutil's), an event's time, then its
  // attribute values (observed black-box).
  for (const auto& section : root.children) {
    if (read_standard_table(section, tables)) continue;
    const auto section_name = local(section.name);
    if (section_name == "objects") {
      for (const auto* on : children(section, "object")) {
        const std::string id = attr_or(*on, "id"), type = attr_or(*on, "type");
        // An empty id or type is no error: drop_empty_ocel_names drops the
        // object (observed black-box), so an empty id may repeat.
        if (const auto [it, added] = types.emplace(id, type); !added && !id.empty())
          throw_repeated_xml_object(id, it->second, type);
        read_standard_object(*on, tables, rows, reject_lists);
      }
    } else if (section_name == "events") {
      const auto read = [&](const std::string& id) { return types.count(id) != 0; };
      for (const auto* en : children(section, "event")) read_standard_event(*en, tables, read, rows, reject_lists);
    }
  }
  return finish_standard(root, tables, rows, reject_lists);
}

// Round OH: a large OCEL 2.0 file is read element by element, the objects
// and events in parts of some megabytes on several threads, instead of as
// one tree in memory. Whatever this way does not take (another dialect, a
// part that does not end where the next one begins, any error) gives
// nothing, and the file is read as every other.
constexpr std::size_t kLargeXml = std::size_t{8} << 20;
constexpr std::size_t kLargeXmlPart = std::size_t{2} << 20;

struct NotReadInParts : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// The elements side by side in `xml`, each given to `take` once it ends.
template <class Take>
void each_element(std::string_view xml, const Take& take) {
  detail::XmlPullParser parser(xml, true, true);
  Node element;
  std::vector<Node*> stack;
  while (true) {
    auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput) break;
    if (token.kind == detail::XmlPullParser::Kind::ProcessingInstruction) continue;
    if (token.kind == detail::XmlPullParser::Kind::CharacterData) {
      if (!stack.empty()) stack.back()->text += token.text;
      continue;
    }
    if (token.kind == detail::XmlPullParser::Kind::StartElement) {
      Node n{std::move(token.name), std::move(token.attributes), {}, {}};
      Node* added = &element;
      if (stack.empty()) {
        element = std::move(n);
      } else {
        stack.back()->children.push_back(std::move(n));
        added = &stack.back()->children.back();
      }
      if (!token.self_closing) stack.push_back(added);
    } else {
      if (stack.empty() || local(stack.back()->name) != local(token.name)) throw NotReadInParts("closing tag");
      stack.pop_back();
    }
    if (stack.empty()) take(element);
  }
  if (!stack.empty()) throw NotReadInParts("end");
}

// Round PZ: the elements of a part as they stand in its text, without a tree of strings for each. Whatever is not as
// Minera, pm4py and the other tools write it (a comment, a prefix, a value of another shape, any error) is NotPlain, and
// the part is read as a tree, which also words what is wrong.
struct NotPlain {};

class ElementViews {
 public:
  struct Attribute { std::string_view name, value; };
  struct Element {
    std::string_view name, text;
    std::uint32_t attribute = 0, attributes = 0;
    std::uint32_t child = 0, next = 0;  // 0: none, as the element itself comes first
  };

  explicit ElementViews(std::string_view xml) : xml_(xml) {}

  // Reads the next element with all in it; false at the end.
  bool read() {
    elements_.clear();
    attributes_.clear();
    decoded_.clear();
    open_.clear();
    while (true) {
      const auto tag = xml_.find('<', at_);
      if (tag == std::string_view::npos) {
        if (!open_.empty()) throw NotPlain{};
        return false;
      }
      if (tag != at_ && !open_.empty()) add_text(xml_.substr(at_, tag - at_));
      at_ = tag + 1;
      if (at_ < xml_.size() && xml_[at_] == '/') {
        ++at_;
        if (open_.empty() || name() != elements_[open_.back().at].name) throw NotPlain{};
        skip_space();
        if (at_ >= xml_.size() || xml_[at_] != '>') throw NotPlain{};
        ++at_;
        open_.pop_back();
      } else {
        start_tag();
      }
      if (open_.empty()) return true;
    }
  }

  const Element& root() const { return elements_.front(); }
  const std::string_view* attribute(const Element& of, std::string_view key) const {
    for (auto i = of.attribute; i < of.attribute + of.attributes; ++i)
      if (attributes_[i].name == key) return &attributes_[i].value;
    return nullptr;
  }
  std::string_view attribute_or(const Element& of, std::string_view key, std::string_view other = {}) const {
    const auto* value = attribute(of, key);
    return value != nullptr ? *value : other;
  }
  const Element* child(const Element& of, std::string_view name) const {
    for (auto at = of.child; at != 0; at = elements_[at].next)
      if (elements_[at].name == name) return &elements_[at];
    return nullptr;
  }
  template <class Take>
  void each(const Element& of, std::string_view name, const Take& take) const {
    for (auto at = of.child; at != 0; at = elements_[at].next)
      if (elements_[at].name == name) take(elements_[at]);
  }

 private:
  struct Open { std::uint32_t at, last = 0; };

  std::string_view name() {
    const auto start = at_;
    while (at_ < xml_.size() && !space(xml_[at_]) && xml_[at_] != '=' && xml_[at_] != '>' && xml_[at_] != '/' && xml_[at_] != ':') ++at_;
    // A comment, a prefix.
    if (at_ == start || at_ >= xml_.size() || xml_[at_] == ':' || xml_[start] == '!' || xml_[start] == '?') throw NotPlain{};
    return xml_.substr(start, at_ - start);
  }
  void skip_space() {
    while (at_ < xml_.size() && space(xml_[at_])) ++at_;
  }
  static bool space(char letter) { return letter == ' ' || (letter >= '\t' && letter <= '\r'); }
  std::string_view decoded(std::string_view text) {
    if (text.find('&') == std::string_view::npos) return text;
    return decoded_.emplace_back(detail::decode_entities(text));
  }
  void add_text(std::string_view run) {
    auto& element = elements_[open_.back().at];
    if (element.text.empty()) {
      element.text = decoded(run);
    } else if (element.name == "attribute") {
      // A value in pieces, with an element between them.
      throw NotPlain{};
    }
  }
  void start_tag() {
    const auto called = name();
    const auto at = static_cast<std::uint32_t>(elements_.size());
    elements_.push_back({called, {}, static_cast<std::uint32_t>(attributes_.size()), 0, 0, 0});
    if (!open_.empty()) {
      auto& [parent, last] = open_.back();
      (last == 0 ? elements_[parent].child : elements_[last].next) = at;
      last = at;
    }
    while (true) {
      skip_space();
      if (at_ >= xml_.size()) throw NotPlain{};
      if (xml_[at_] == '>') {
        ++at_;
        open_.push_back({at});
        break;
      }
      if (xml_[at_] == '/') {
        if (xml_.substr(at_, 2) != "/>") throw NotPlain{};
        at_ += 2;
        break;
      }
      const auto key = name();
      skip_space();
      if (at_ >= xml_.size() || xml_[at_] != '=') throw NotPlain{};
      ++at_;
      skip_space();
      if (at_ >= xml_.size() || (xml_[at_] != '"' && xml_[at_] != '\'')) throw NotPlain{};
      const auto end = xml_.find(xml_[at_], at_ + 1);
      if (end == std::string_view::npos) throw NotPlain{};
      attributes_.push_back({key, decoded(xml_.substr(at_ + 1, end - at_ - 1))});
      at_ = end + 1;
    }
    elements_[at].attributes = static_cast<std::uint32_t>(attributes_.size()) - elements_[at].attribute;
  }

  std::string_view xml_;
  std::size_t at_ = 0;
  std::vector<Element> elements_;
  std::vector<Attribute> attributes_;
  std::vector<Open> open_;
  std::deque<std::string> decoded_;  // the views of texts with "&amp;" and the like
};

// read_standard_object and read_standard_event for elements as they stand in the text.
class PlainRows {
 public:
  PlainRows(std::string_view xml, const StandardTables& tables, StandardRows& rows)
      : views_(xml), tables_(tables), rows_(rows) {}

  void objects() {
    auto& log = rows_.log;
    while (views_.read()) {
      const auto& on = views_.root();
      if (on.name != "object") continue;
      const std::string id(views_.attribute_or(on, "id")), type(views_.attribute_or(on, "type"));
      const auto* attributes = views_.child(on, "attributes");
      if (attributes == nullptr) throw NotPlain{};
      keys_.clear();
      entries_.clear();
      views_.each(*attributes, "attribute", [&](const ElementViews::Element& element) {
        const auto* named = views_.attribute(element, "name");
        const auto* when = views_.attribute(element, "time");
        if (named == nullptr || when == nullptr) throw NotPlain{};
        auto value = value_of(element, declared(object_kinds_, tables_.object_types, tables_.object_untyped,
                                                rows_.object_dates, rows_.object_texts, type, *named));
        if (*when != "0" && !when->starts_with("1970-01-01T00:00:00")) check_time(*when);
        auto key = static_cast<std::uint32_t>(std::find(keys_.begin(), keys_.end(), *named) - keys_.begin());
        if (key == keys_.size()) keys_.push_back(*named);
        entries_.push_back({key, std::move(value), *when});
      });
      // By name, in the order the names come in; the first value of each is the object's own.
      if (entries_.size() != keys_.size())
        std::stable_sort(entries_.begin(), entries_.end(), [](const Entry& a, const Entry& b) { return a.key < b.key; });
      OcelObject object{id, type, {}};
      object.attributes.reserve(keys_.size());
      for (std::size_t i = 0; i < entries_.size(); ++i) {
        auto& [key, value, when] = entries_[i];
        if (i == 0 || entries_[i - 1].key != key) object.attributes.push_back({std::string(keys_[key]), std::move(value)});
        else log.object_changes.push_back({id, type, std::string(when), std::string(keys_[key]), std::move(value)});
      }
      log.objects.push_back(std::move(object));
      if (type != last_type_ || log.objects.size() == 1) log.object_type_attributes.try_emplace(last_type_ = type);
      for (const std::string_view links : {"relationships", "objects"})
        views_.each(on, links, [&](const ElementViews::Element& list) {
          views_.each(list, "relationship", [&](const ElementViews::Element& link) {
            log.o2o.push_back({id, std::string(views_.attribute_or(link, "object-id", views_.attribute_or(link, "objectId"))),
                               std::string(views_.attribute_or(link, "qualifier"))});
          });
        });
    }
  }

  // `known`: the objects read before.
  void events(const ocel_ids::PlaceTable& known) {
    auto& log = rows_.log;
    while (views_.read()) {
      const auto& en = views_.root();
      if (en.name != "event") continue;
      const auto* when = views_.attribute(en, "time") ? views_.attribute(en, "time") : views_.attribute(en, "timestamp");
      if (when == nullptr) throw NotPlain{};
      check_time(*when);
      OcelEvent event{std::string(views_.attribute_or(en, "id")),
                      std::string(views_.attribute_or(en, "type", views_.attribute_or(en, "activity"))), std::string(*when), {}};
      if (const auto* attributes = views_.child(en, "attributes"))
        views_.each(*attributes, "attribute", [&](const ElementViews::Element& element) {
          const auto* named = views_.attribute(element, "name");
          if (named == nullptr) throw NotPlain{};
          auto value = value_of(element, declared(event_kinds_, tables_.event_types, tables_.event_untyped,
                                                  rows_.event_dates, rows_.event_texts, event.activity, *named));
          event.attributes.push_back({std::string(*named), std::move(value)});
        });
      if (event.activity != last_type_ || log.events.empty()) log.event_type_attributes.try_emplace(last_type_ = event.activity);
      views_.each(en, "objects", [&](const ElementViews::Element& list) {
        views_.each(list, "relationship", [&](const ElementViews::Element& link) {
          const auto object = views_.attribute_or(link, "object-id", views_.attribute_or(link, "objectId"));
          if (known.contains(object))
            log.relations.push_back({event.id, std::string(object), std::string(views_.attribute_or(link, "qualifier"))});
        });
      });
      log.events.push_back(std::move(event));
    }
  }

 private:
  enum class Kind { kText, kDate, kFloat };
  struct Declared { std::string type, key; Kind kind; };
  struct Entry { std::uint32_t key; OcelValue value; std::string_view when; };

  // How the values of an attribute are read (standard_xml_value), found out once.
  Kind declared(std::vector<Declared>& kinds, const StandardXmlAttributeTypes& table, const StandardXmlUntypedNames& untyped,
                StandardXmlUntypedNames& dates, StandardXmlUntypedNames& texts, const std::string& type, std::string_view key) {
    for (const auto& known : kinds)
      if (known.key == key && known.type == type) return known.kind;
    const std::string named(key);
    if (has_name(untyped, type, named)) throw NotPlain{};
    const auto* as = declared_as(table, type, named);
    StandardRows::note(dates, texts, type, named, as);
    const auto kind = as == nullptr                              ? Kind::kText
                      : as->find("date") != std::string::npos  ? Kind::kDate
                      : as->find("float") != std::string::npos ? Kind::kFloat
                                                               : Kind::kText;
    kinds.push_back({type, named, kind});
    return kind;
  }
  OcelValue value_of(const ElementViews::Element& element, Kind kind) {
    if (views_.attribute(element, "type") != nullptr || views_.attribute(element, "value") != nullptr || element.child != 0)
      throw NotPlain{};
    const auto text = element.text;
    if (kind == Kind::kFloat) {
      const auto number = detail::parse_python_float_text(std::string(text));
      if (!number) throw NotPlain{};
      return *number;
    }
    if (kind == Kind::kDate) {
      if (text.empty()) throw NotPlain{};
      check_time(text);
    }
    return text.empty() ? std::string("None") : std::string(text);
  }
  // Many changes and events have the time of the one before.
  void check_time(std::string_view text) {
    if (text == checked_ && !checked_.empty()) return;
    check_ocel2_xml_date_text(text);
    checked_.assign(text);
  }

  ElementViews views_;
  const StandardTables& tables_;
  StandardRows& rows_;
  std::vector<Declared> object_kinds_, event_kinds_;
  std::vector<std::string_view> keys_;
  std::vector<Entry> entries_;
  std::string checked_, last_type_;
};

// Reads the objects or events in `xml`, what a section holds, into `rows`.
void read_section_in_parts(std::string_view xml, bool events, const StandardTables& tables, StandardRows& rows,
                           bool reject_lists) {
  // An object is known once it has been read; the ids stay where they are
  // while events are read.
  ocel_ids::PlaceTable known(events ? rows.log.objects.size() : 0);
  if (events)
    for (const auto& object : rows.log.objects) known.add(object.id);
  const auto read = [&](const std::string& id) { return known.contains(id); };
  const std::string_view first = events ? "<event " : "<object ";
  std::vector<std::size_t> starts{0};
  for (auto at = kLargeXmlPart; at < xml.size(); at = starts.back() + kLargeXmlPart) {
    const auto next = xml.find(first, at);
    if (next == std::string_view::npos) break;
    starts.push_back(next);
  }
  starts.push_back(xml.size());
  std::vector<StandardRows> parts(starts.size() - 1);
  detail::in_parallel_tasks(parts.size(), xml.size(), kLargeXmlPart, [&](std::size_t i) {
    const auto text = xml.substr(starts[i], starts[i + 1] - starts[i]);
    try {
      PlainRows plain(text, tables, parts[i]);
      if (events) plain.events(known);
      else plain.objects();
      return;
    } catch (const NotPlain&) {
    } catch (const std::invalid_argument&) {
    }
    parts[i] = {};
    each_element(text, [&](const Node& element) {
      const auto name = local(element.name);
      if (events && name == "event") read_standard_event(element, tables, read, parts[i], reject_lists);
      if (!events && name == "object") read_standard_object(element, tables, parts[i], reject_lists);
    });
  });
  std::size_t objects = rows.log.objects.size(), listed = rows.log.events.size(), relations = rows.log.relations.size();
  for (const auto& part : parts) {
    objects += part.log.objects.size();
    listed += part.log.events.size();
    relations += part.log.relations.size();
  }
  rows.log.objects.reserve(objects);
  rows.log.events.reserve(listed);
  rows.log.relations.reserve(relations);
  for (auto& part : parts) rows.append(std::move(part));
  if (events) return;
  ocel_ids::PlaceTable ids(rows.log.objects.size());
  std::size_t named = 0;
  for (const auto& object : rows.log.objects) {
    if (object.id.empty()) continue;
    ids.add(object.id);
    if (ids.size() != ++named) throw NotReadInParts("an object listed twice");
  }
}

// Round OK: the same for a large OCEL 1.0 file of the reference's shape (ids, activities, types and times as keyed
// children). `log` gets its events and objects, `times` and `change_keys` what parse_classic answers.
struct ClassicRows {
  Ocel log;
  std::vector<OcelXmlTime> times;
  std::vector<std::string> change_keys;
};

// What stands between the first `<name>` from `from` on and the last `</name>`.
std::optional<std::string_view> whole_section(std::string_view xml, std::string_view name, std::size_t from) {
  const std::string opening = "<" + std::string(name) + ">", closing = "</" + std::string(name) + ">";
  const auto begin = xml.find(opening, from);
  if (begin == std::string_view::npos) return std::nullopt;
  const auto end = xml.rfind(closing);
  if (end == std::string_view::npos || end < begin + opening.size()) return std::nullopt;
  return xml.substr(begin + opening.size(), end - begin - opening.size());
}

std::vector<ClassicRows> read_classic_in_parts(std::string_view xml, bool events, const ocel_ids::PlaceTable& known,
                                               bool reject_lists) {
  struct Known {
    const ocel_ids::PlaceTable& ids;
    [[nodiscard]] std::size_t count(const std::string& id) const { return ids.contains(id) ? 1 : 0; }
  };
  const std::string_view tag = events ? "<event>" : "<object>";
  std::vector<std::size_t> starts{0};
  for (auto at = kLargeXmlPart; at < xml.size(); at = starts.back() + kLargeXmlPart) {
    const auto next = xml.find(tag, at);
    if (next == std::string_view::npos) break;
    starts.push_back(next);
  }
  starts.push_back(xml.size());
  std::vector<ClassicRows> parts(starts.size() - 1);
  detail::in_parallel_tasks(parts.size(), xml.size(), kLargeXmlPart, [&](std::size_t i) {
    auto& part = parts[i];
    std::unordered_map<std::string, std::string> types;
    std::vector<HeldColumnChange> held;
    std::vector<XmlFrameOverride> overrides;
    std::vector<std::string_view> keys;
    each_element(xml.substr(starts[i], starts[i + 1] - starts[i]), [&](const Node& element) {
      if (element.name != tag.substr(1, tag.size() - 2) || !element.attrs.empty())
        throw NotReadInParts("another element");
      // Each key once: of a repeated one parse_classic reads every value, though one counts.
      keys.clear();
      bool named = false;
      for (const auto& c : element.children) {
        const auto* key = exact_attr(c, "key");
        if (key == nullptr || std::find(keys.begin(), keys.end(), *key) != keys.end())
          throw NotReadInParts("the element's keys");
        keys.push_back(*key);
        named = named || (*key == "id" && !reference_name(c).empty());
      }
      if (!named) throw NotReadInParts("no id");
      if (events) read_reference_event(element, part.log, reject_lists, Known{known}, part.times, overrides);
      else read_reference_object(element, part.log, reject_lists, types, held, part.change_keys);
      if (!held.empty() || !overrides.empty()) throw NotReadInParts("a frame column");
    });
  });
  return parts;
}

std::optional<ClassicRows> parse_large_classic(std::string_view xml, bool reject_lists) {
  try {
    // The section that begins first, then the other one; another element of their names is found where the parts are
    // read. What stands around the two is little, and says nothing this reader keeps.
    const auto head = xml.substr(0, xml.find("<events>"));
    const bool events_first = head.find("<objects>") == std::string_view::npos;
    const auto opened = whole_section(xml, events_first ? "events" : "objects", 0);
    if (!opened) return std::nullopt;
    const auto& first = *opened;
    const auto followed = whole_section(xml, events_first ? "objects" : "events",
                                        static_cast<std::size_t>(first.data() - xml.data()) + first.size());
    if (!followed) return std::nullopt;
    const auto& second = *followed;
    const auto& events = events_first ? first : second;
    const auto& objects = events_first ? second : first;
    const auto at = [&](const char* place) { return static_cast<std::size_t>(place - xml.data()); };
    std::string around(xml.substr(0, at(first.data())));
    around += xml.substr(at(first.data()) + first.size(), at(second.data()) - at(first.data()) - first.size());
    around += xml.substr(at(second.data()) + second.size());
    const auto root = parse_tree(around);
    if (attr(root, "ocelVersion") != nullptr) return std::nullopt;
    if (children(root, "events").size() != 1 || children(root, "objects").size() != 1) return std::nullopt;
    for (const auto& section : root.children)
      if (section.name != "global" && section.name != "events" && section.name != "objects") return std::nullopt;

    ClassicRows all;
    const auto append = [&](std::vector<ClassicRows>& parts) {
      const auto move_rows = [](auto& rows, auto& more) {
        rows.insert(rows.end(), std::make_move_iterator(more.begin()), std::make_move_iterator(more.end()));
        std::remove_reference_t<decltype(more)>().swap(more);
      };
      std::size_t listed_objects = 0, listed_events = 0, relations = 0;
      for (const auto& part : parts) {
        listed_objects += part.log.objects.size();
        listed_events += part.log.events.size();
        relations += part.log.relations.size();
      }
      all.log.objects.reserve(all.log.objects.size() + listed_objects);
      all.log.events.reserve(all.log.events.size() + listed_events);
      all.log.relations.reserve(all.log.relations.size() + relations);
      for (auto& part : parts) {
        move_rows(all.log.objects, part.log.objects);
        move_rows(all.log.events, part.log.events);
        move_rows(all.log.relations, part.log.relations);
        move_rows(all.log.object_changes, part.log.object_changes);
        move_rows(all.times, part.times);
        move_rows(all.change_keys, part.change_keys);
        for (auto& [type, schema] : part.log.object_type_attributes) all.log.object_type_attributes[type].merge(schema);
        for (auto& [type, schema] : part.log.event_type_attributes) all.log.event_type_attributes[type].merge(schema);
      }
    };
    auto read_objects = read_classic_in_parts(objects, false, ocel_ids::PlaceTable(), reject_lists);
    append(read_objects);
    ocel_ids::PlaceTable known(all.log.objects.size());
    for (const auto& object : all.log.objects) known.add(object.id);
    if (known.size() != all.log.objects.size()) return std::nullopt;  // an object listed twice
    auto read_events = read_classic_in_parts(events, true, known, reject_lists);
    append(read_events);
    return all;
  } catch (const std::exception&) {
    return std::nullopt;  // the other way tells what is wrong
  }
}

std::optional<Ocel> parse_large_standard(std::string_view xml, bool reject_lists) {
  StandardTables tables;
  StandardRows rows;
  Node root;  // without the objects and events
  bool standard = false;
  std::vector<Node*> stack;
  std::size_t offset = 0;
  try {
    detail::XmlPullParser parser(xml, true, true);
    while (true) {
      auto token = parser.next();
      if (token.kind == detail::XmlPullParser::Kind::EndOfInput) break;
      if (token.kind == detail::XmlPullParser::Kind::ProcessingInstruction) continue;
      if (token.kind == detail::XmlPullParser::Kind::CharacterData) {
        if (!stack.empty()) stack.back()->text += token.text;
        continue;
      }
      if (token.kind == detail::XmlPullParser::Kind::StartElement) {
        Node n{std::move(token.name), std::move(token.attributes), {}, {}};
        Node* added = &root;
        if (stack.empty()) {
          if (!root.name.empty()) return std::nullopt;
          root = std::move(n);
          standard = attr(root, "ocelVersion") != nullptr;
        } else {
          stack.back()->children.push_back(std::move(n));
          added = &stack.back()->children.back();
        }
        if (!token.self_closing) stack.push_back(added);
        const auto name = local(added->name);
        const bool events = name == "events";
        if (stack.size() != 2 || stack.back() != added || (!events && name != "objects")) {
          if (stack.size() == 1 && added != &root && read_standard_table(*added, tables)) standard = true;
          continue;
        }
        if (!standard) return std::nullopt;
        // The section goes up to its closing tag: an object lists others in
        // elements of the same name, so the last one before the events.
        const auto begin = offset + parser.position();
        const auto end_tag = "</" + added->name + ">";
        const auto following = events ? std::string_view::npos : xml.find("<events", begin);
        const auto end = xml.rfind(end_tag, following);
        if (end == std::string_view::npos || end < begin) return std::nullopt;
        read_section_in_parts(xml.substr(begin, end - begin), events, tables, rows, reject_lists);
        offset = end;
        parser = detail::XmlPullParser(xml.substr(end), true, true);
        continue;
      }
      if (stack.empty() || local(stack.back()->name) != local(token.name)) return std::nullopt;
      const auto* closed = stack.back();
      stack.pop_back();
      if (stack.size() == 1 && read_standard_table(*closed, tables)) standard = true;
    }
    if (root.name.empty() || !stack.empty() || !standard) return std::nullopt;
    return finish_standard(root, tables, rows, reject_lists);
  } catch (const std::exception&) {
    return std::nullopt;  // the other way tells what is wrong
  }
}

void validate_references(const Ocel& log) {
  const ocel_ids::Relations ids(log);
  for (std::size_t i = 0; i < log.relations.size(); ++i)
    if (!ids.listed(i)) throw std::invalid_argument("OCEL XML relation references unknown id");
  for (const auto& relation : log.o2o) {
    if (!ids.objects.contains(relation.source_id) ||
        !ids.objects.contains(relation.target_id)) {
      throw std::invalid_argument("OCEL XML O2O relation references unknown id");
    }
  }
  for (const auto& relation : log.e2e) {
    if (!ids.events.contains(relation.source_id) ||
        !ids.events.contains(relation.target_id)) {
      throw std::invalid_argument("OCEL XML E2E relation references unknown id");
    }
  }
  for (const auto& change : log.object_changes) {
    if (!ids.objects.contains(change.object_id)) {
      throw std::invalid_argument("OCEL XML object change references unknown id");
    }
  }
}

// Attribute values as lxml escapes them: markup characters and the
// whitespace an XML parser would otherwise normalize to spaces.
std::string esc(std::string_view s) {
  std::string o;
  o.reserve(s.size());
  for (char c : s) {
    switch (c) {
      case '&': o += "&amp;"; break;
      case '<': o += "&lt;"; break;
      case '>': o += "&gt;"; break;
      case '"': o += "&quot;"; break;
      case '\n': o += "&#10;"; break;
      case '\r': o += "&#13;"; break;
      case '\t': o += "&#9;"; break;
      default: o += c; break;
    }
  }
  return o;
}
// Element text as lxml escapes it.
std::string esc_text(std::string_view s) {
  std::string o;
  o.reserve(s.size());
  for (char c : s) {
    switch (c) {
      case '&': o += "&amp;"; break;
      case '<': o += "&lt;"; break;
      case '>': o += "&gt;"; break;
      case '\r': o += "&#13;"; break;
      default: o += c; break;
    }
  }
  return o;
}
std::string value_text(const OcelValue& v) { if (std::holds_alternative<std::nullptr_t>(v)) return {}; if (const auto* b = std::get_if<bool>(&v)) return *b ? "true" : "false"; if (const auto* i = std::get_if<std::int64_t>(&v)) return std::to_string(*i); if (const auto* d = std::get_if<double>(&v)) return ocel_frame::float_repr(*d); return std::get<std::string>(v); }
std::string value_tag(const OcelValue& v) { if (std::holds_alternative<std::nullptr_t>(v)) return "null"; if (std::holds_alternative<bool>(v)) return "boolean"; if (std::holds_alternative<std::int64_t>(v)) return "int"; if (std::holds_alternative<double>(v)) return "float"; return "string"; }

using StandardXmlTypeTable = ocel_frame::TypeDeclarations;

void collect_standard_types(const Ocel& log, StandardXmlTypeTable& object_types,
                            StandardXmlTypeTable& event_types) {
  ocel_frame::reference_type_declarations(log, object_types, event_types);
}
void write_standard_type_table(std::ostream& out, std::string_view container,
                               std::string_view element,
                               const StandardXmlTypeTable& types) {
  if (types.empty()) {
    out << "  <" << container << "/>\n";
    return;
  }
  out << "  <" << container << ">\n";
  for (const auto& [type, attributes] : types) {
    out << "    <" << element << " name=\"" << esc(type) << "\">\n";
    if (attributes.empty()) {
      out << "      <attributes/>\n";
    } else {
      out << "      <attributes>\n";
      for (const auto& [name, declared_type] : attributes)
        out << "        <attribute name=\"" << esc(name) << "\" type=\""
            << esc(declared_type) << "\"/>\n";
      out << "      </attributes>\n";
    }
    out << "    </" << element << ">\n";
  }
  out << "  </" << container << ">\n";
}
// An OCEL 2.0 attribute: the value as element text, as the reference writes
// and reads it, with the value's own type (which the reference ignores in
// favour of the declaration) so a native reader keeps it. Booleans read as
// Python's str(True)/str(False). The reference leaves null values out; its
// reader calls float(None) on an empty float element.
// A value of an attribute the catalog declares a date (`date`) is written as
// the reference writes its datetime64 column: the UTC isoformat
// ("2024-02-01T08:30:00+00:00", fractions kept).
void write_standard_value(std::ostream& out, const OcelValue& v, std::string_view key,
                          std::string_view indent, std::string_view time = {},
                          bool date = false, bool drop_reserved = false) {
  if (std::holds_alternative<std::nullptr_t>(v)) return;
  if (drop_reserved && reserved_name(key)) return;
  out << indent << "<attribute name=\"" << esc(key) << "\"";
  if (!time.empty()) out << " time=\"" << esc(time) << "\"";
  if (const auto* text = date ? ocel_frame::date_value_text(v) : nullptr) {
    out << " type=\"date\">"
        << esc_text(ocel_frame::utc_timestamp_text(*text, 'T', "+00:00")) << "</attribute>\n";
    return;
  }
  out << " type=\"" << value_tag(v) << "\">";
  const auto* flag = std::get_if<bool>(&v);
  out << esc_text(flag ? (*flag ? "True" : "False") : value_text(v)) << "</attribute>\n";
}
// An OCEL 1.0 XML value as the reference writer emits it: floats as <float> with
// Python's repr (an integer in a float64 frame column is a float there),
// every other scalar as <string> with Python's str. Nulls are left out.
// A value of an attribute the catalog declares a date (`date`) is a <date>
// in UTC with a "Z", as the reference writes a datetime64 column.
// In a column that mixes dates with other values (`mixed_dates`), the frame
// column is an object column and the reference writes each date as the
// <string> of its isoformat ("2024-02-01T08:30:00+00:00"), observed black-box.
void write_classic_value(std::ostream& out, const OcelValue& v, std::string_view key,
                         std::string_view indent, bool float_column = false,
                         bool date = false, bool mixed_dates = false, bool printed_float = false) {
  if (std::holds_alternative<std::nullptr_t>(v)) return;
  if (const auto* text = date ? ocel_frame::date_value_text(v) : nullptr) {
    if (mixed_dates) {
      out << indent << "<string key=\"" << esc(key) << "\" value=\""
          << esc(ocel_frame::utc_timestamp_text(*text, 'T', "+00:00")) << "\"/>\n";
      return;
    }
    out << indent << "<date key=\"" << esc(key) << "\" value=\""
        << esc(classic_xml_timestamp_text(*text)) << "\"/>\n";
    return;
  }
  const auto* integer = std::get_if<std::int64_t>(&v);
  // Round EK: a float of an object column (floats next to texts, booleans or
  // datetimes) is the <string> of its repr (observed black-box).
  if (const auto* real = std::get_if<double>(&v); float_column && (real != nullptr || integer)) {
    const double number = real != nullptr ? *real : static_cast<double>(*integer);
    if (!std::isfinite(number)) return;
    out << indent << "<float key=\"" << esc(key) << "\" value=\""
        << ocel_frame::float_repr(number) << "\"/>\n";
    return;
  }
  // Round EO: an int of an object column that prints as float64
  // (Columns::printed_dtype) is the <string> of its float repr.
  if (integer != nullptr && printed_float) {
    out << indent << "<string key=\"" << esc(key) << "\" value=\""
        << ocel_frame::float_repr(static_cast<double>(*integer)) << "\"/>\n";
    return;
  }
  out << indent << "<string key=\"" << esc(key) << "\" value=\""
      << esc(ocel_frame::python_str(v)) << "\"/>\n";
}

}  // namespace

Ocel parse_ocel_xml(std::string_view xml, const OcelXmlImportOptions& options) {
  if (xml.size() > options.max_bytes) throw std::invalid_argument("OCEL XML file exceeds the " + ocel_limit_text(options.max_bytes) + " OCEL limit");
  Ocel log;
  auto large = xml.size() >= kLargeXml ? parse_large_standard(xml, options.reject_unsupported) : std::nullopt;
  auto large_classic =
      !large && xml.size() >= kLargeXml ? parse_large_classic(xml, options.reject_unsupported) : std::nullopt;
  const Node root = large || large_classic ? Node{} : parse_tree(xml);
  const bool standard = large || child(root, "object-types") != nullptr || child(root, "event-types") != nullptr || attr(root, "ocelVersion") != nullptr;
  std::vector<OcelXmlTime> classic_times;
  std::vector<HeldColumnChange> held_changes;
  std::vector<XmlFrameOverride> overrides;
  if (large) log = std::move(*large);
  else if (standard) log = parse_standard(root, options.reject_unsupported);
  else {
    std::vector<std::string> change_keys;
    if (large_classic) {
      log = std::move(large_classic->log);
      classic_times = std::move(large_classic->times);
      change_keys = std::move(large_classic->change_keys);
    } else {
      classic_times = parse_classic(root, log, options.reject_unsupported, held_changes, overrides, change_keys);
    }
    mark_classic_xml_texts(log);
    hint_classic_xml_change_frame(log, change_keys);
  }
  // The rows a vmap ocel:* entry drops from the events frame (see
  // XmlFrameOverride): an id other than the own one drops the row unless a
  // relation names it (then it is held).
  std::unordered_set<std::string> dropped_events;
  if (!overrides.empty()) {
    std::unordered_set<std::string> related;
    for (const auto& relation : log.relations) related.insert(relation.event_id);
    for (auto& frame : overrides) {
      if (frame.frame_id) {
        if (related.count(*frame.frame_id)) {
          if (frame.held.empty())
            frame.held = "OCEL XML event " + frame.event_id + " vmap entry ocel:eid " +
                         ocel_frame::python_str_repr(*frame.frame_id) +
                         ": pm4py puts it in the events frame next to the rows it names, which a "
                         "native OCEL cannot hold";
        } else {
          frame.drop = true;
        }
      }
      if (frame.drop) dropped_events.insert(frame.event_id);
    }
    // An id listed by another event too names rows a native OCEL cannot
    // tell apart from the dropped one.
    std::unordered_map<std::string, std::size_t> listed;
    for (const auto& event : log.events) ++listed[event.id];
    for (const auto& id : dropped_events)
      if (listed[id] > 1)
        throw std::invalid_argument("OCEL XML event " + id +
                                    ": a vmap ocel:* entry drops one of the rows under this id, "
                                    "which a native OCEL cannot tell apart");
  }
  // Both reference XML readers build the events frame activity first.
  log.event_activity_first = true;
  // Round EO: read_ocel_xml has no O2O frame of links (float64), nor has
  // read_ocel2_xml without one (Ocel::untyped_o2o).
  log.untyped_o2o = !standard || log.o2o.empty();
  // read_ocel2_xml also drops an object link to an unlisted object (the
  // classic reader raises on a relation to one).
  if (standard) {
    ocel_ids::PlaceTable object_ids(log.objects.size());
    for (const auto& object : log.objects) object_ids.add(object.id);
    std::erase_if(log.o2o, [&](const OcelO2oRelation& relation) {
      return !object_ids.contains(relation.source_id) || !object_ids.contains(relation.target_id);
    });
  }
  validate_references(log);
  // Both reference XML readers fail on a file without an event-object
  // relation to a listed object (observed black-box: AttributeError).
  // Round EJ: read_ocel2_xml says "'NoneType' object has no attribute
  // 'index'" (observed black-box); round EO: read_ocel_xml too (bank b56).
  if (log.relations.empty()) throw std::invalid_argument("'NoneType' object has no attribute 'index'");
  // Round EU: then its events frame, whose time column refuses an offset of
  // a day or more next to other zones (observed black-box).
  if (standard) check_ocel2_xml_event_time_offsets(log);
  // The OCEL 2.0 XML reader reads dates leniently, the classic one as ISO.
  if (standard) sort_ocel_events_by_timestamp(log, OcelTimestampReader::kDateutil);
  else sort_ocel_xml_events(log, classic_times);
  // Round EH: no event with a timestamp element leaves pm4py a time column
  // of None (see Ocel::none_event_times).
  if (!standard && !classic_times.empty() &&
      std::all_of(classic_times.begin(), classic_times.end(),
                  [](const OcelXmlTime& time) { return time.kind == OcelXmlTime::Kind::kMissing; }))
    log.none_event_times = true;
  // Both XML readers convert date values: OCEL 2.0 the declared ones here,
  // OCEL 1.0 each <date> element as parse_classic reads it.
  if (standard) convert_ocel_date_attributes(log, OcelTimestampReader::kDateutil);
  // Both drop events without id or activity and objects without id or type
  // (after reading every date, which can raise), then the events and objects
  // without relations.
  drop_empty_ocel_names(log);
  drop_unrelated_ocel_entries(log);
  // Round EG: the rows a vmap ocel:* entry drops go after the objects their
  // relations name were kept; with no relation left, no event or object
  // stays (see XmlFrameOverride).
  if (!dropped_events.empty()) {
    std::erase_if(log.events, [&](const OcelEvent& event) { return dropped_events.count(event.id) != 0; });
    std::erase_if(log.relations, [&](const OcelRelation& relation) {
      return dropped_events.count(relation.event_id) != 0;
    });
    std::erase_if(log.e2e, [&](const OcelE2eRelation& relation) {
      return dropped_events.count(relation.source_id) || dropped_events.count(relation.target_id);
    });
    if (log.relations.empty()) {
      log.events.clear();
      log.objects.clear();
      log.object_changes.clear();
      log.o2o.clear();
      held_changes.clear();
    }
  }
  for (const auto& frame : overrides) {
    if (frame.held.empty()) continue;
    const bool remains = std::any_of(log.events.begin(), log.events.end(), [&](const OcelEvent& event) {
      return frame.column ? true : event.id == frame.event_id;
    });
    if (remains && (frame.column || !frame.drop)) throw std::invalid_argument(frame.held);
  }
  // An OCEL 1.0 object change of ocel:oid or ocel:type whose row survives
  // (see read_reference_object) is refused (declared).
  if (!held_changes.empty()) {
    std::unordered_set<std::string> object_ids;
    for (const auto& object : log.objects) object_ids.insert(object.id);
    for (const auto& change : held_changes)
      if (object_ids.count(change.object_id))
        throw std::invalid_argument(
            "OCEL XML object change of " + change.key + ": pm4py writes it into the change "
            "frame's own column, which a native OCEL cannot hold");
  }
  // Round ES: both reference XML readers lose an event attribute "@@index"
  // (see drop_reader_event_index).
  ocel_frame::drop_reader_event_index(log);
  return log;
}

Ocel import_ocel_xml(std::istream& input, const OcelXmlImportOptions& options) { std::ostringstream s; s << input.rdbuf(); return parse_ocel_xml(s.str(), options); }
Ocel import_ocel_xml(const std::filesystem::path& path, const OcelXmlImportOptions& options) { std::ifstream f(path, std::ios::binary); if (!f) throw std::runtime_error("Unable to open OCEL XML: " + path.string()); return import_ocel_xml(f, options); }

namespace {

// The OCEL 1.0 XML global log names the reference writer computes.
bool computed_classic_global(std::string_view key) {
  if (key.starts_with("ocel:global-event.") || key.starts_with("ocel:global-object."))
    return true;  // written back in their scopes
  static const std::set<std::string, std::less<>> computed = {
      "ocel:global-log.version", "ocel:global-log.ordering",
      "ocel:global-log.ocel:version", "ocel:global-log.ocel:ordering",
      "ocel:global-log.attribute-names", "ocel:global-log.object-types",
      "ocel:global-log.ocel:attribute-names", "ocel:global-log.ocel:object-types"};
  return computed.contains(key);
}

}  // namespace

// OCEL 1.0 XML as the reference writer emits it: the computed global scopes,
// then events and objects in log order with keyed <string>/<float>/<date>
// values. The format has no qualifiers, object-to-object or event-to-event
// links, object changes or other globals; without allow_lossy an OCEL holding
// any of them is rejected instead of losing them silently.
void write_ocel_xml_legacy(std::ostream& out, const Ocel& log, const OcelXmlExportOptions& options) {
  if (!options.allow_lossy) {
    validate_references(log);
    const bool qualified = std::any_of(log.relations.begin(), log.relations.end(),
                                       [](const auto& r) { return !r.qualifier.empty(); });
    const bool globals = std::any_of(log.globals.begin(), log.globals.end(),
                                     [](const auto& g) { return !computed_classic_global(g.first); });
    if (qualified || !log.o2o.empty() || !log.e2e.empty() || !log.object_changes.empty() || globals)
      throw std::invalid_argument(
          "OCEL 1.0 XML cannot represent relation qualifiers, O2O/E2E links, object "
          "changes or globals; export OCEL 2.0 XML or allow lossy export");
  }
  if (options.include_declaration) out << "<?xml version='1.0' encoding='UTF-8'?>\n";
  out << "<log>\n";
  // The event and object scopes hold the log's globals of those scopes (an
  // OCEL read from OCEL 2.0 has none); the log scope is computed.
  for (const std::string scope : {"event", "object"}) {
    const auto prefix = "ocel:global-" + scope + ".";
    std::ostringstream entries;
    for (const auto& [key, value] : log.globals)
      if (key.starts_with(prefix))
        write_classic_value(entries, value, std::string_view(key).substr(prefix.size()), "    ");
    auto text = entries.str();
    // write_ocel_xml fills an undeclared scope with its default.
    if (text.empty() && scope == "event" && !log.global_event_scope)
      text = "    <string key=\"ocel:activity\" value=\"__INVALID__\"/>\n";
    if (text.empty() && scope == "object" && !log.global_object_scope)
      text = "    <string key=\"ocel:type\" value=\"__INVALID__\"/>\n";
    if (text.empty()) out << "  <global scope=\"" << scope << "\"/>\n";
    else out << "  <global scope=\"" << scope << "\">\n" << text << "  </global>\n";
  }
  // Round EO: the attribute names are the frames' columns, those the dropped
  // rows add included (OcelFrameHint), observed black-box.
  const auto attribute_names = ocel_frame::frame_attribute_names(log);
  std::vector<std::string> object_types;
  std::unordered_set<std::string> seen_types;
  for (const auto& object : log.objects)
    if (seen_types.insert(object.type).second) object_types.push_back(object.type);
  out << "  <global scope=\"log\">\n";
  if (attribute_names.empty()) {
    out << "    <list key=\"attribute-names\"/>\n";
  } else {
    out << "    <list key=\"attribute-names\">\n";
    for (const auto& name : attribute_names)
      out << "      <string key=\"attribute-name\" value=\"" << esc(name) << "\"/>\n";
    out << "    </list>\n";
  }
  if (object_types.empty()) {
    out << "    <list key=\"object-types\"/>\n";
  } else {
    out << "    <list key=\"object-types\">\n";
    for (const auto& type : object_types)
      out << "      <string key=\"object-type\" value=\"" << esc(type) << "\"/>\n";
    out << "    </list>\n";
  }
  out << "    <string key=\"version\" value=\"1.0\"/>\n    <string key=\"ordering\" value=\"timestamp\"/>\n  </global>\n";
  const ocel_rows::RowsById<OcelRelation> relations(log.relations, [](const OcelRelation& r) -> std::string_view { return r.event_id; });
  // Round EM: with the rows the reader or writer dropped (OcelFrameHint).
  const auto event_frame = ocel_frame::event_frame(log);
  const auto object_frame = ocel_frame::object_frame(log);
  const auto write_list = [](std::ostream& out, std::string_view key, const auto& body, bool empty) {
    if (empty) {
      out << "      <list key=\"" << key << "\"/>\n";
      return;
    }
    out << "      <list key=\"" << key << "\">\n";
    body();
    out << "      </list>\n";
  };
  const auto has_value = [](const std::vector<OcelAttribute>& attributes) {
    return std::any_of(attributes.begin(), attributes.end(), [](const auto& a) {
      if (std::holds_alternative<std::nullptr_t>(a.value) || reserved_name(a.key)) return false;
      const auto* real = std::get_if<double>(&a.value);
      return real == nullptr || std::isfinite(*real);
    });
  };
  // The keys whose frame column mixes date values with other values (one
  // events frame and one objects frame, across activities and types).
  // Round EK: naive next to aware datetimes make an object column too.
  const auto mixed_date_keys = [](const auto& entries, const OcelTypeCatalog& catalog,
                                  const auto& owner_of, const OcelFrameHint& hint) {
    ocel_frame::Columns columns;
    columns.seed(hint);
    for (const auto& entry : entries) columns.observe_row(entry.attributes, catalog, owner_of(entry));
    std::set<std::string, std::less<>> mixed;
    for (const auto& key : columns.names())
      if (const auto* stats = columns.stats(key);
          stats != nullptr && stats->has_date() && columns.dtype(key) == ocel_frame::Dtype::kObject)
        mixed.insert(key);
    return mixed;
  };
  const auto mixed_event_dates = mixed_date_keys(
      log.events, log.event_type_attributes, [](const OcelEvent& event) -> const std::string& { return event.activity; },
      log.event_frame_hint);
  const auto mixed_object_dates = mixed_date_keys(
      log.objects, log.object_type_attributes, [](const OcelObject& object) -> const std::string& { return object.type; },
      log.object_frame_hint);
  // A CSV log whose times share an offset is written in that wall clock,
  // labelled "Z" as the reference does (see shared_nonzero_offset).
  const auto event_offset = event_time_offset(log);
  if (log.events.empty()) {
    out << "  <events/>\n";
  } else {
    out << "  <events>\n";
    // Round ER: the event's id, then its other own fields (activity,
    // timestamp and the "ocel:"-prefixed attributes, unprefixed) in the
    // frame's column order (OcelFrameHint::reserved; the id comes first even
    // where the frame puts the time first; observed black-box, probes er
    // csv/px and the time-first CSV bank).
    std::vector<std::string> fields{"ocel:eid"};
    for (auto& name : ocel_frame::frame_column_order(
             log.event_frame_hint,
             log.event_activity_first ? std::vector<std::string>{"ocel:eid", "ocel:activity", "ocel:timestamp"}
                                      : std::vector<std::string>{"ocel:eid", "ocel:timestamp", "ocel:activity"},
             event_frame.names()))
      if (reserved_name(name) && name != "ocel:eid") fields.push_back(std::move(name));
    ocel_rows::write_rows(out, log.events.size(), [&](std::ostream& out, std::size_t row) {
      const auto& event = log.events[row];
      // Fields in the reference frame's column order: id, timestamp,
      // activity for a log read from JSON, activity first after XML.
      out << "    <event>\n";
      for (const auto& field : fields) {
        if (field == "ocel:eid") {
          out << "      <string key=\"id\" value=\"" << esc(event.id) << "\"/>\n";
        } else if (field == "ocel:activity") {
          out << "      <string key=\"activity\" value=\"" << esc(event.activity) << "\"/>\n";
        } else if (field == "ocel:timestamp") {
          // Round EG: the reference writes no timestamp for a NaT time (an
          // OCEL 2.0 SQLite '' or NULL), as for any missing cell (observed
          // black-box).
          // Round EL: a raw time (OcelRawTime) as its Python value: a str as a
          // string, NaN left out, an int or float raises lxml's TypeError
          // (observed black-box, probe el wo.py).
          if (event.raw_time == OcelRawTime::kInt || event.raw_time == OcelRawTime::kFloat)
            throw std::invalid_argument(std::string("TypeError: Argument must be bytes or unicode, got '") +
                                        (event.raw_time == OcelRawTime::kInt ? "int" : "float") + "'");
          if (event.raw_time == OcelRawTime::kStr)
            out << "      <string key=\"timestamp\" value=\"" << esc(event.timestamp) << "\"/>\n";
          else if (ocel_raw_time_missing(event.raw_time)) {
          } else if (!ocel_frame::nat_time_text(event.timestamp))
            out << "      <date key=\"timestamp\" value=\""
                << esc(event_offset ? ocel_frame::offset_timestamp_text(event.timestamp, 'T',
                                                                        event_offset, "Z")
                                    : classic_xml_timestamp_text(event.timestamp))
                << "\"/>\n";
        } else {
          for (const auto& attribute : event.attributes)
            if (attribute.key == field) {
              // Round ES: write_ocel_xml sets such a cell as the element's
              // value as it is: a datetime of a datetime64 column is a
              // <date>, a str a <string>, an int, float or bool raises
              // lxml's TypeError (NaN is left out; observed black-box,
              // probe es x2).
              const auto& value = attribute.value;
              const auto key = std::string_view(attribute.key).substr(5);
              if (std::holds_alternative<std::nullptr_t>(value)) break;
              if (const auto* real = std::get_if<double>(&value); real != nullptr && std::isnan(*real)) break;
              const bool date = ocel_frame::reference_date_value(log.event_type_attributes, event.activity, attribute);
              if (date && !mixed_event_dates.contains(attribute.key)) {
                write_classic_value(out, value, key, "      ", false, true);
                break;
              }
              if (!date && !std::holds_alternative<std::string>(value)) {
                const bool float_column = event_frame.dtype(attribute.key) == ocel_frame::Dtype::kFloat64 ||
                                          event_frame.printed_dtype(attribute.key) == ocel_frame::Dtype::kFloat64;
                const char* type = std::holds_alternative<bool>(value) ? "bool"
                                   : std::holds_alternative<double>(value) || float_column ? "float"
                                                                                           : "int";
                throw std::invalid_argument(std::string("TypeError: Argument must be bytes or unicode, got '") +
                                            type + "'");
              }
              write_classic_value(out, value, key, "      ");
              break;
            }
        }
      }
      const auto rows = relations.of(event.id);
      // Round ET: one element per relation row, an object related twice
      // (two qualifiers) listed twice (observed black-box, fuzz files
      // h88_0018, h88_0183: read_ocel2_sqlite keeps both rows).
      write_list(out, "omap", [&] {
        for (const auto* relation : rows)
          out << "        <string key=\"object-id\" value=\"" << esc(relation->object_id) << "\"/>\n";
      }, rows.empty());
      // Round EK: in the frame's column order (observed black-box).
      write_list(out, "vmap", [&] {
        for (const auto* attribute : ocel_frame::frame_row(event.attributes, event_frame))
          if (!reserved_name(attribute->key))
            write_classic_value(out, attribute->value, attribute->key, "        ",
                                event_frame.dtype(attribute->key) == ocel_frame::Dtype::kFloat64,
                                !attribute->text && ocel_frame::declared_date(log.event_type_attributes,
                                                                              event.activity, attribute->key),
                                mixed_event_dates.contains(attribute->key),
                                event_frame.printed_dtype(attribute->key) == ocel_frame::Dtype::kFloat64);
      }, !has_value(event.attributes));
      out << "    </event>\n";
    });
    out << "  </events>\n";
  }
  if (log.objects.empty()) {
    out << "  <objects/>\n";
  } else {
    out << "  <objects>\n";
    ocel_rows::write_rows(out, log.objects.size(), [&](std::ostream& out, std::size_t row) {
      const auto& object = log.objects[row];
      out << "    <object>\n      <string key=\"id\" value=\"" << esc(object.id)
          << "\"/>\n      <string key=\"type\" value=\"" << esc(object.type) << "\"/>\n";
      write_list(out, "ovmap", [&] {
        for (const auto* attribute : ocel_frame::frame_row(object.attributes, object_frame))
          if (!reserved_name(attribute->key))
            write_classic_value(out, attribute->value, attribute->key, "        ",
                                object_frame.dtype(attribute->key) == ocel_frame::Dtype::kFloat64,
                                !attribute->text && ocel_frame::declared_date(log.object_type_attributes,
                                                                              object.type, attribute->key),
                                mixed_object_dates.contains(attribute->key),
                                object_frame.printed_dtype(attribute->key) == ocel_frame::Dtype::kFloat64);
      }, !has_value(object.attributes));
      out << "    </object>\n";
    });
    out << "  </objects>\n";
  }
  out << "</log>\n";
}

// OCEL 2.0 XML as the reference writer emits it (object-to-object links in an
// <objects> child of each object), with events, objects, attributes and
// relations in log order. Event-to-event links and globals, which the
// reference format lacks, follow in their own sections.
void write_ocel_xml(std::ostream& out, const Ocel& input,
                    const OcelXmlExportOptions& options) {
  // Round EH: as both reference XML writers, without the events and objects
  // that have no event-object relation.
  std::optional<Ocel> written;
  const Ocel& log = ocel_written_entries(input, written);
  if (options.format != OcelXmlFormat::kStandard) {
    write_ocel_xml_legacy(out, log, options);
    return;
  }
  if (!options.allow_lossy) validate_references(log);
  // Round EK: write_ocel2_xml takes each change time's isoformat in log
  // order. A change-time column holding a text pm4py could not read is no
  // datetime64 column: the text raises "'str' object has no attribute
  // 'isoformat'", and a missing time is None next to read dates (an object
  // column) or NaN without any (pandas' str dtype), observed black-box (probe
  // ek t/p11.py). Without such a text a missing time prints "NaT" (EJ1-7).
  // Round EL: a change whose field is no column of the changes frame (no
  // object type declares it, no object and no other change gives it a
  // value: an OCEL 2.0 SQLite change of '' or of a field its table lacks)
  // raises KeyError at its row, before its time is read; a raw change time
  // (OcelRawTime) raises its Python type's error (observed black-box, probe
  // el wo.py).
  {
    const auto readable = [](const std::string& text) {
      const auto parsed = minera::parse_timestamp_exact(text);
      return parsed && ocel_frame::civil_timestamp(*parsed).has_value();
    };
    bool any_date = false, any_text = false;
    for (const auto& change : log.object_changes) {
      // Round EO: a text an OCEL 2.0 reader kept (OcelRawTime::kStr) keeps
      // the column object too, so a NaT there is None (observed black-box,
      // g52_0224).
      if (change.raw_time == OcelRawTime::kStr && !ocel_frame::pandas_nat_time_text(change.timestamp))
        any_text = true;
      if (change.raw_time != OcelRawTime::kNone || ocel_frame::pandas_nat_time_text(change.timestamp)) continue;
      (readable(change.timestamp) ? any_date : any_text) = true;
    }
    std::unordered_set<std::string_view> columns;
    for (const auto& [type, schema] : log.object_type_attributes)
      for (const auto& [name, declared] : schema) columns.insert(name);
    for (const auto& object : log.objects)
      for (const auto& attribute : object.attributes) columns.insert(attribute.key);
    for (const auto& change : log.object_changes)
      if (!std::holds_alternative<std::nullptr_t>(change.value)) columns.insert(change.field);
    const auto type_error = [](const char* type) {
      throw std::invalid_argument(std::string("AttributeError: '") + type + "' object has no attribute 'isoformat'");
    };
    for (const auto& change : log.object_changes) {
      if (!columns.count(change.field))
        throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(change.field));
      if (change.raw_time != OcelRawTime::kNone) type_error(ocel_raw_time_type(change.raw_time));
      if (!any_text) continue;
      if (ocel_frame::pandas_nat_time_text(change.timestamp)) type_error(any_date ? "NoneType" : "float");
      if (!readable(change.timestamp)) type_error("str");
    }
  }
  if (options.include_declaration)
    out << "<?xml version='1.0' encoding='UTF-8'?>\n";

  StandardXmlTypeTable object_types;
  StandardXmlTypeTable event_types;
  collect_standard_types(log, object_types, event_types);
  out << "<log>\n";
  write_standard_type_table(out, "object-types", "object-type", object_types);
  write_standard_type_table(out, "event-types", "event-type", event_types);

  const ocel_rows::RowsById<OcelObjectChange> changes(log.object_changes, [](const OcelObjectChange& c) -> std::string_view { return c.object_id; });
  const ocel_rows::RowsById<OcelO2oRelation> o2o(log.o2o, [](const OcelO2oRelation& r) -> std::string_view { return r.source_id; });
  const ocel_rows::RowsById<OcelRelation> relations(log.relations, [](const OcelRelation& r) -> std::string_view { return r.event_id; });
  // Round EK: a row's values in the frame's column order (observed
  // black-box), see ocel_frame::frame_row.
  // Round EM: with the rows the reader or writer dropped (OcelFrameHint).
  const auto standard_event_frame = ocel_frame::event_frame(log);
  const auto standard_object_frame = ocel_frame::object_frame(log);
  // Round FA: an int of a float64 frame column prints as a float, as the
  // changes' do below (an exact filter's input keeps its ints, see
  // parse_ocel_json_literal_names; observed black-box: read_ocel2_sqlite's
  // union of the type tables, bank s107_0027).
  const auto frame_value = [](const OcelAttribute& attribute, const ocel_frame::Columns& frame) -> OcelValue {
    if (const auto* integer = std::get_if<std::int64_t>(&attribute.value);
        integer != nullptr && frame.dtype(attribute.key) == ocel_frame::Dtype::kFloat64)
      return static_cast<double>(*integer);
    return attribute.value;
  };
  ocel_frame::Columns standard_change_frame;
  standard_change_frame.seed(log.change_frame_hint);
  for (const auto& change : log.object_changes) {
    standard_change_frame.add_rows(1);
    standard_change_frame.observe_change(change);
  }
  out << (log.objects.empty() ? "  <objects/>\n" : "  <objects>\n");
  ocel_rows::write_rows(out, log.objects.size(), [&](std::ostream& out, std::size_t row) {
    const auto& object = log.objects[row];
    out << "    <object id=\"" << esc(object.id) << "\" type=\""
        << esc(object.type) << "\">\n";
    std::ostringstream attributes;
    const auto object_date = [&](const std::string& key) {
      return ocel_frame::declared_date(log.object_type_attributes, object.type, key);
    };
    for (const auto* attribute : ocel_frame::frame_row(object.attributes, standard_object_frame))
      write_standard_value(attributes, frame_value(*attribute, standard_object_frame), attribute->key, "        ",
                           "1970-01-01T00:00:00Z", !attribute->text && object_date(attribute->key), true);
    // Round EJ: an object's changes in log order, as write_ocel2_xml writes
    // them (observed black-box: not sorted by time).
    const auto object_changes = changes.of(object.id);
    // Like the reference, a field without a base value gets no null base
    // entry: its first change reads back as the base, as PM4Py reads its own
    // export.
    // A NaT change time (the empty text) prints "NaT" (observed black-box).
    // Round EK: a change of a null value prints Python's str of it,
    // "None" (observed black-box).
    // Round EM: the changes frame's time column that reaches the writer is
    // a UTC datetime64 column (every reader converts with utc=True; a column
    // pandas cannot convert raised above), so a naive time prints "+00:00"
    // too (observed black-box: g52_0107).
    const auto change_time_text = [](const std::string& text) {
      auto printed = ocel_frame::utc_timestamp_text(text, 'T', "+00:00");
      if (ocel_frame::naive_timestamp_text(text)) printed += "+00:00";
      return printed;
    };
    // Round EO: an int of a float64 changes frame column prints as a float
    // (observed black-box: read_ocel2_sqlite's union of the type tables).
    const auto change_value = [&](const OcelObjectChange& change) -> OcelValue {
      if (std::holds_alternative<std::nullptr_t>(change.value)) return std::string("None");
      if (const auto* integer = std::get_if<std::int64_t>(&change.value);
          integer != nullptr && standard_change_frame.dtype(change.field) == ocel_frame::Dtype::kFloat64)
        return static_cast<double>(*integer);
      return change.value;
    };
    for (const auto* change : object_changes)
      write_standard_value(attributes, change_value(*change),
                           change->field, "        ",
                           ocel_frame::pandas_nat_time_text(change->timestamp)
                               ? std::string("NaT")
                               : change_time_text(change->timestamp),
                           // Round ES: a change of an "ocel:"-prefixed field
                           // is written (observed black-box, probe es x3).
                           !change->text && object_date(change->field), false);
    const auto text = attributes.str();
    if (text.empty()) out << "      <attributes/>\n";
    else out << "      <attributes>\n" << text << "      </attributes>\n";
    const auto links = o2o.of(object.id);
    if (!links.empty()) {
      out << "      <objects>\n";
      for (const auto* relation : links) {
        // Round EW: a number qualifier (an int64 or float64 qualifier
        // column of read_ocel2_sqlite's object_object table) reaches lxml's
        // attribute setter as a number (observed black-box); the event
        // relationships print its str.
        // Round EX: a bool one too (read_ocel2_json, read_ocel_json; probe
        // ex p/wj.py); an event-object one prints "True" or "False".
        if (relation->qualifier_kind != OcelQualifierKind::kStr)
          throw std::invalid_argument(
              std::string("TypeError: Argument must be bytes or unicode, got '") +
              (relation->qualifier_kind == OcelQualifierKind::kInt     ? "int"
               : relation->qualifier_kind == OcelQualifierKind::kFloat ? "float"
                                                                       : "bool") +
              "'");
        out << "        <relationship object-id=\"" << esc(relation->target_id)
            << "\" qualifier=\"" << esc(relation->qualifier) << "\"/>\n";
      }
      out << "      </objects>\n";
    }
    out << "    </object>\n";
  });
  if (!log.objects.empty()) out << "  </objects>\n";
  // A CSV log whose times share an offset is written in that offset, as
  // the reference does (see shared_nonzero_offset).
  const auto event_offset = event_time_offset(log);
  // Round EH: a time column of None (Ocel::none_event_times) fails on the
  // first event's isoformat (observed black-box).
  if (log.none_event_times && !log.events.empty())
    throw std::invalid_argument("AttributeError: 'NoneType' object has no attribute 'isoformat'");
  // Round EL: and so does a raw time column (OcelRawTime), with the first
  // event's Python type (observed black-box).
  if (!log.events.empty() && log.events.front().raw_time != OcelRawTime::kNone) {
    const auto kind = log.events.front().raw_time;
    throw std::invalid_argument(std::string("AttributeError: '") +
                                ocel_raw_time_type(kind) +
                                "' object has no attribute 'isoformat'");
  }
  out << (log.events.empty() ? "  <events/>\n" : "  <events>\n");
  ocel_rows::write_rows(out, log.events.size(), [&](std::ostream& out, std::size_t row) {
    const auto& event = log.events[row];
    out << "    <event id=\"" << esc(event.id) << "\" type=\""
        << esc(event.activity) << "\" time=\""
        // Round EG: a NaT time (an OCEL 2.0 SQLite '' or NULL) is written
        // as pandas prints it (observed black-box).
        << (ocel_frame::nat_time_text(event.timestamp)
                ? std::string("NaT")
                : esc(ocel_frame::offset_timestamp_text(event.timestamp, 'T', event_offset,
                                                        event_offset ? std::nullopt
                                                                     : std::optional<std::string_view>("+00:00"))))
        << "\">\n";
    std::ostringstream attributes;
    for (const auto* attribute : ocel_frame::frame_row(event.attributes, standard_event_frame))
      write_standard_value(attributes, frame_value(*attribute, standard_event_frame), attribute->key, "        ", {},
                           !attribute->text && ocel_frame::declared_date(log.event_type_attributes,
                                                                         event.activity, attribute->key),
                           true);
    const auto text = attributes.str();
    if (text.empty()) out << "      <attributes/>\n";
    else out << "      <attributes>\n" << text << "      </attributes>\n";
    const auto rows = relations.of(event.id);
    if (rows.empty()) {
      out << "      <objects/>\n";
    } else {
      out << "      <objects>\n";
      for (const auto* relation : rows)
        out << "        <relationship object-id=\"" << esc(relation->object_id)
            << "\" qualifier=\"" << esc(relation->qualifier) << "\"/>\n";
      out << "      </objects>\n";
    }
    out << "    </event>\n";
  });
  if (!log.events.empty()) out << "  </events>\n";
  if (!log.e2e.empty()) {
    out << "  <e2e>\n";
    for (const auto& relation : log.e2e)
      out << "    <relationship source-event-id=\""
          << esc(relation.source_id) << "\" target-event-id=\""
          << esc(relation.target_id) << "\" qualifier=\""
          << esc(relation.qualifier) << "\"/>\n";
    out << "  </e2e>\n";
  }
  // The reference OCEL 1.0 writers' own globals (scope defaults, computed
  // log scope) are left out, as the OCEL 2.0 JSON writer leaves them out.
  if (std::any_of(log.globals.begin(), log.globals.end(), [](const auto& global) {
        return !ocel_reference_generated_global(global.first, global.second);
      })) {
    out << "  <globals>\n";
    for (const auto& [key, value] : log.globals)
      if (!ocel_reference_generated_global(key, value))
        write_standard_value(out, value, key, "    ");
    out << "  </globals>\n";
  }
  out << "</log>\n";
}

std::string serialize_ocel_xml(const Ocel& log, const OcelXmlExportOptions& options) { std::ostringstream out; write_ocel_xml(out, log, options); return std::move(out).str(); }
void export_ocel_xml(const Ocel& log, const std::filesystem::path& path, const OcelXmlExportOptions& options) { std::ofstream out(path, std::ios::binary); if (!out) throw std::runtime_error("Unable to create OCEL XML: " + path.string()); write_ocel_xml(out, log, options); }

}  // namespace minera
