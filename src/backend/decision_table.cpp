#include "minera/decision_table.hpp"

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <set>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

#include "minera/conformance.hpp"
#include "minera/decision_mining.hpp"
#include "decision_choices.hpp"

namespace minera {
namespace {

std::optional<double> parse_number(std::string_view text) {
  if (text.empty()) return std::nullopt;
  std::string copy(text);
  char* end = nullptr;
  errno = 0;
  const double value = std::strtod(copy.c_str(), &end);
  if (end != copy.c_str() + copy.size() || !std::isfinite(value)) {
    return std::nullopt;
  }
  return value;
}

void write_json_string(std::string& out, std::string_view value) {
  constexpr char hex[] = "0123456789abcdef";
  out += '"';
  for (const unsigned char c : value) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          out += "\\u00";
          out += hex[c >> 4];
          out += hex[c & 15];
        } else {
          out += static_cast<char>(c);
        }
    }
  }
  out += '"';
}

detail::DecisionChoices table_choices(const EventLog& log, const PetriNet& net,
                                      const DecisionTableOptions& options,
                                      const detail::DecisionReplayPaths& paths) {
  detail::DecisionChoiceOptions scope;
  scope.scope = detail::DecisionScope::kLastEvents;
  scope.include_trace_attributes = options.include_trace_attributes;
  scope.attributes = options.attributes;
  scope.lookback = options.lookback;
  return detail::collect_decision_choices(log, net, paths, scope);
}

// An attribute as one table's rows hold it.
struct TableAttribute {
  const detail::DecisionColumn* column = nullptr;
  bool numeric = false;
  std::vector<std::uint32_t> cells;       // the values the rows hold, by text
  std::vector<std::uint32_t> position_of; // by cell: its place in `cells`
  [[nodiscard]] std::size_t encoded_columns() const { return numeric ? 1 : cells.size(); }
};

std::vector<TableAttribute> table_attributes(const detail::DecisionChoices& observed, std::size_t decision,
                                             const DecisionTableOptions& options) {
  std::vector<TableAttribute> out;
  for (const auto& column : observed.columns) {
    if (!options.attributes.empty() && column.key.empty()) continue;
    TableAttribute attribute{&column, true, {}, {}};
    attribute.position_of.assign(column.values.size() + 1, 0);
    for (const auto& choice : observed.choices[decision]) {
      const auto cell = column.cell(choice.context);
      if (cell == 0 || attribute.position_of[cell] != 0) continue;
      attribute.position_of[cell] = 1;
      attribute.cells.push_back(cell);
      attribute.numeric = attribute.numeric && parse_number(column.values[cell - 1]).has_value();
    }
    if (attribute.cells.empty()) continue;
    std::sort(attribute.cells.begin(), attribute.cells.end(),
              [&](std::uint32_t a, std::uint32_t b) { return column.values[a - 1] < column.values[b - 1]; });
    for (std::size_t i = 0; i < attribute.cells.size(); ++i)
      attribute.position_of[attribute.cells[i]] = static_cast<std::uint32_t>(i);
    out.push_back(std::move(attribute));
  }
  return out;
}

EncodedDecisionTable encode_table(const detail::DecisionChoices& observed, std::size_t decision,
                                  std::vector<std::string> classes,
                                  const std::vector<TableAttribute>& attributes) {
  EncodedDecisionTable result;
  result.place = observed.places[decision];
  result.classes = std::move(classes);
  std::vector<std::vector<std::optional<double>>> numbers(attributes.size());
  for (std::size_t a = 0; a < attributes.size(); ++a) {
    const auto& column = *attributes[a].column;
    if (attributes[a].numeric) {
      result.feature_names.push_back(column.key);
      numbers[a].resize(column.values.size() + 1);
      for (const auto cell : attributes[a].cells) numbers[a][cell] = parse_number(column.values[cell - 1]);
    } else {
      for (const auto cell : attributes[a].cells)
        result.feature_names.push_back(column.key + "=" + std::string(column.values[cell - 1]));
    }
  }
  const auto& choices = observed.choices[decision];
  result.rows.reserve(choices.size());
  for (const auto& choice : choices) {
    DecisionTableRow row;
    row.target = choice.branch;
    row.features.assign(result.feature_names.size(), 0.0);
    std::size_t at = 0;
    for (std::size_t a = 0; a < attributes.size(); ++a) {
      const auto cell = attributes[a].column->cell(choice.context);
      if (attributes[a].numeric) row.features[at] = cell == 0 ? std::nullopt : numbers[a][cell];
      else if (cell != 0) row.features[at + attributes[a].position_of[cell]] = 1.0;
      at += attributes[a].encoded_columns();
    }
    result.rows.push_back(std::move(row));
  }
  return result;
}

std::optional<std::string> cell_text(const detail::DecisionColumn& column, std::size_t context) {
  const auto cell = column.cell(context);
  if (cell == 0) return std::nullopt;
  return std::string(column.values[cell - 1]);
}

std::vector<std::string> branch_labels(const PetriNet& net, const std::vector<std::size_t>& transitions) {
  std::vector<std::string> out;
  for (const auto transition : transitions) out.push_back(detail::decision_branch_label(net, transition));
  return out;
}

std::string grouped(std::uint64_t number) {
  auto text = std::to_string(number);
  for (std::size_t at = text.size(); at > 3; at -= 3) text.insert(at - 3, 1, ',');
  return text;
}

}  // namespace

namespace detail {

void check_decision_table_options(const PetriNet& net, const DecisionTableOptions& options) {
  if (options.lookback == 0)
    throw std::invalid_argument("decision table lookback must be positive");
  if (options.lookback > kMaxDecisionLookback)
    throw std::invalid_argument("decision table lookback exceeds safety limit");
  for (const auto& transition : net.transitions())
    for (const auto place : transition.inputs)
      if (place >= net.place_count())
        throw std::invalid_argument("decision table transition place is invalid");
}

DecisionTablesResult mine_decision_tables(const EventLog& log, const PetriNet& net,
                                          const DecisionTableOptions& options,
                                          const DecisionReplayPaths& paths) {
  const auto observed = table_choices(log, net, options, paths);
  DecisionTablesResult result;
  result.observed_traces = paths.observed_traces();
  result.replayed_traces = paths.replayed_traces;
  result.aligned_traces = paths.aligned_traces;
  result.alignment_failures = paths.alignment_failures;
  result.trace_count = log.trace_count();
  result.activity_attribute = options.mining.activity_attribute.empty()
                                 ? "concept:name"
                                 : options.mining.activity_attribute;
  // The places come in order, so the tables do.
  std::vector<std::pair<std::size_t, std::vector<TableAttribute>>> tables;
  std::uint64_t cells = 0;
  for (std::size_t d = 0; d < observed.places.size(); ++d) {
    if (observed.choices[d].empty()) continue;
    tables.push_back({d, table_attributes(observed, d, options)});
    std::uint64_t width = 0;
    for (const auto& attribute : tables.back().second) width += attribute.encoded_columns();
    cells += width * observed.choices[d].size();
  }
  if (options.preview_rows && cells > kDecisionPreviewCells) {
    for (const auto& [d, attributes] : tables) {
      DecisionAttributeTable table;
      table.place = observed.places[d];
      table.classes = branch_labels(net, observed.outgoing[d]);
      for (const auto& attribute : attributes)
        table.attributes.push_back({attribute.column->key, attribute.numeric, attribute.cells.size()});
      const auto& choices = observed.choices[d];
      table.row_count = choices.size();
      for (std::size_t i = 0; i < std::min(choices.size(), *options.preview_rows); ++i) {
        DecisionAttributeRow row;
        row.target = choices[i].branch;
        for (const auto& attribute : attributes)
          row.values.push_back(cell_text(*attribute.column, choices[i].context));
        table.rows.push_back(std::move(row));
      }
      result.attribute_tables.push_back(std::move(table));
    }
    return result;
  }
  if (options.max_cells != 0 && cells > options.max_cells)
    throw std::invalid_argument(
        "the encoded decision tables would hold " + grouped(cells) +
        " cells, one column for every different value, which is more than fits in memory: "
        "name the attributes to encode, without order numbers and other values of single cases");
  for (const auto& [d, attributes] : tables)
    result.tables.push_back(encode_table(observed, d, branch_labels(net, observed.outgoing[d]), attributes));
  return result;
}

}  // namespace detail

DecisionTablesResult mine_decision_tables(const EventLog& log, const PetriNet& net,
                                          const DecisionTableOptions& options) {
  detail::check_decision_table_options(net, options);
  const auto paths = detail::collect_decision_replay_paths(log, net, options.mining.activity_attribute);
  detail::check_decision_mining_options(options.mining);
  return detail::mine_decision_tables(log, net, options, paths);
}

std::string decision_table_csv(const EventLog& log, const PetriNet& net,
                               const DecisionTableOptions& options, std::size_t place) {
  detail::check_decision_table_options(net, options);
  const auto paths = detail::collect_decision_replay_paths(log, net, options.mining.activity_attribute);
  const auto observed = table_choices(log, net, options, paths);
  const auto at = std::find(observed.places.begin(), observed.places.end(), place);
  const auto d = static_cast<std::size_t>(at - observed.places.begin());
  if (at == observed.places.end() || observed.choices[d].empty())
    throw std::invalid_argument("the log makes no choice at place " + std::to_string(place));
  std::string out;
  const auto field = [&](std::string_view text) {
    if (text.find_first_of(",\"\r\n") == std::string_view::npos) {
      out += text;
      return;
    }
    out += '"';
    for (const char c : text) {
      if (c == '"') out += '"';
      out += c;
    }
    out += '"';
  };
  const auto attributes = table_attributes(observed, d, options);
  const auto classes = branch_labels(net, observed.outgoing[d]);
  out += "row_position,target,class";
  for (const auto& attribute : attributes) {
    out += ',';
    field(attribute.column->key);
  }
  out += "\r\n";
  std::size_t position = 0;
  for (const auto& choice : observed.choices[d]) {
    out += std::to_string(position++);
    out += ',';
    out += std::to_string(choice.branch);
    out += ',';
    field(classes[choice.branch]);
    for (const auto& attribute : attributes) {
      out += ',';
      if (const auto cell = attribute.column->cell(choice.context)) field(attribute.column->values[cell - 1]);
    }
    out += "\r\n";
  }
  return out;
}

std::string serialize_decision_tables_json(const DecisionTablesResult& result) {
  if (result.observed_traces > result.trace_count)
    throw std::invalid_argument("decision table observed trace count is invalid");
  const bool by_attribute = !result.attribute_tables.empty();
  std::string out = "{\"family\":\"DECISION_TABLES\",\"variant\":";
  out += by_attribute ? "\"attributes\"" : "\"encoded\"";
  out += ",\"activity_attribute\":";
  write_json_string(out, result.activity_attribute.empty()
                            ? "concept:name"
                            : result.activity_attribute);
  const auto count = [&](std::string_view name, std::uint64_t value) {
    out += name;
    out += std::to_string(value);
  };
  count(",\"trace_count\":", result.trace_count);
  count(",\"observed_traces\":", result.observed_traces);
  count(",\"replayed_traces\":", result.replayed_traces);
  count(",\"aligned_traces\":", result.aligned_traces);
  count(",\"alignment_failures\":", result.alignment_failures);
  const auto list = [&](std::string_view name, const auto& items, const auto& write) {
    out += name;
    out += '[';
    bool first = true;
    for (const auto& item : items) {
      if (!first) out += ',';
      first = false;
      write(item);
    }
    out += ']';
  };
  const auto text = [&](const std::string& value) { write_json_string(out, value); };
  if (by_attribute) {
    list(",\"tables\":", result.attribute_tables, [&](const DecisionAttributeTable& table) {
      count("{\"place\":", table.place);
      list(",\"classes\":", table.classes, text);
      list(",\"attributes\":", table.attributes, [&](const DecisionAttribute& attribute) {
        out += "{\"key\":";
        text(attribute.key);
        out += attribute.numeric ? ",\"numeric\":true" : ",\"numeric\":false";
        count(",\"value_count\":", attribute.value_count);
        out += '}';
      });
      count(",\"row_count\":", table.row_count);
      list(",\"rows\":", table.rows, [&](const DecisionAttributeRow& row) {
        if (row.values.size() != table.attributes.size())
          throw std::invalid_argument("decision table row width differs");
        if (row.target >= table.classes.size())
          throw std::invalid_argument("decision table target is out of range");
        list("{\"values\":", row.values, [&](const std::optional<std::string>& value) {
          if (value) text(*value);
          else out += "null";
        });
        count(",\"target\":", row.target);
        out += '}';
      });
      out += '}';
    });
    out += '}';
    return out;
  }
  list(",\"tables\":", result.tables, [&](const EncodedDecisionTable& table) {
    count("{\"place\":", table.place);
    list(",\"classes\":", table.classes, text);
    list(",\"feature_names\":", table.feature_names, text);
    list(",\"rows\":", table.rows, [&](const DecisionTableRow& row) {
      if (row.features.size() != table.feature_names.size())
        throw std::invalid_argument("decision table row width differs");
      list("{\"features\":", row.features, [&](const std::optional<double>& value) {
        if (!value) {
          out += "null";
        } else if (*value == 1.0) {
          out += '1';
        } else if (*value == 0.0 && !std::signbit(*value)) {
          out += '0';
        } else {
          char number[40];
          std::snprintf(number, sizeof number, "%.17g", *value);
          out += number;
        }
      });
      if (row.target >= table.classes.size())
        throw std::invalid_argument("decision table target is out of range");
      count(",\"target\":", row.target);
      out += '}';
    });
    out += '}';
  });
  out += '}';
  return out;
}

namespace {

bool reference_skipped_key(const std::string& key) {
  return key == "concept:name" || key == "time:timestamp" ||
         key == "lifecycle:transition";
}

// The encodable scalar attributes of one event, resource included.
std::vector<const EventAttribute*> reference_event_attributes(
    const Event& event, EventAttribute& resource) {
  std::vector<const EventAttribute*> out;
  if (event.has_resource()) {
    resource.key = "org:resource";
    resource.value = event.resource;
    resource.kind = AttributeKind::kString;
    out.push_back(&resource);
  }
  for (const auto& attribute : event.attributes) {
    if (attribute.is_null || attribute.container != AttributeContainerKind::kScalar ||
        reference_skipped_key(attribute.key) || attribute.key == "org:resource")
      continue;
    out.push_back(&attribute);
  }
  return out;
}

}  // namespace

ReferenceDecisionTable reference_decision_table(
    const EventLog& log, const PetriNet& net, std::size_t place,
    const TokenReplayOptions& replay) {
  if (place >= net.place_count())
    throw std::out_of_range("decision place is out of range");
  std::vector<std::optional<std::string>> labels;
  for (const auto& transition : net.transitions()) {
    if (std::find(transition.inputs.begin(), transition.inputs.end(), place) ==
        transition.inputs.end())
      continue;
    labels.push_back(transition.activity
                         ? std::optional<std::string>(net.activities().at(*transition.activity))
                         : std::nullopt);
  }

  // Attribute keys present in every trace, with the kind each one keeps.
  enum class Kind { kString, kNumber, kOther };
  std::map<std::string, Kind> common;
  bool first = true;
  for (const auto& trace : log.traces) {
    std::map<std::string, Kind> present;
    for (const auto& event : trace.events) {
      EventAttribute resource;
      for (const auto* attribute : reference_event_attributes(event, resource)) {
        const Kind kind = attribute->kind == AttributeKind::kString ? Kind::kString
                          : attribute->kind == AttributeKind::kInt ||
                                  attribute->kind == AttributeKind::kFloat
                              ? Kind::kNumber
                              : Kind::kOther;
        const auto [it, inserted] = present.emplace(attribute->key, kind);
        if (!inserted && it->second != kind) it->second = Kind::kOther;
      }
    }
    if (first) {
      common = std::move(present);
      first = false;
      continue;
    }
    for (auto it = common.begin(); it != common.end();) {
      const auto match = present.find(it->first);
      if (match == present.end()) {
        it = common.erase(it);
        continue;
      }
      if (match->second != it->second) it->second = Kind::kOther;
      ++it;
    }
  }

  const auto result = replay_token_result(log, net, replay);
  std::vector<std::vector<std::size_t>> fired(log.traces.size());
  for (const auto& row : result.traces)
    if (row.trace_index < fired.size()) fired[row.trace_index] = row.activated_transitions;

  std::map<std::vector<std::string>, std::size_t> variant_of;
  std::vector<std::vector<std::size_t>> variant_traces;
  for (std::size_t index = 0; index < log.traces.size(); ++index) {
    std::vector<std::string> key;
    for (const auto& event : log.traces[index].events) key.push_back(event.activity);
    const auto [found, added] = variant_of.emplace(std::move(key), variant_traces.size());
    if (added) variant_traces.emplace_back();
    variant_traces[found->second].push_back(index);
  }

  struct Observation {
    std::optional<std::string> label;
    const Event* event;
  };
  std::vector<Observation> observations;
  for (const auto& traces : variant_traces) {
    for (const auto index : traces) {
      const auto& events = log.traces[index].events;
      std::optional<std::size_t> previous;
      std::size_t consumed = 0;
      for (const auto transition_index : fired[index]) {
        const auto& transition = net.transitions().at(transition_index);
        const std::optional<std::string> label =
            transition.activity
                ? std::optional<std::string>(net.activities().at(*transition.activity))
                : std::nullopt;
        if (previous && *previous < events.size() &&
            std::find(labels.begin(), labels.end(), label) != labels.end())
          observations.push_back({label, &events[*previous]});
        if (transition.activity) previous = consumed++;
      }
    }
  }
  if (observations.empty())
    throw std::invalid_argument("the decision point has no observations");

  // Per row, the value of each common attribute, as text.
  std::vector<std::map<std::string, const EventAttribute*>> values(observations.size());
  std::vector<EventAttribute> resources(observations.size());
  for (std::size_t row = 0; row < observations.size(); ++row)
    for (const auto* attribute :
         reference_event_attributes(*observations[row].event, resources[row]))
      if (common.count(attribute->key)) values[row].emplace(attribute->key, attribute);

  ReferenceDecisionTable table;
  std::vector<std::pair<std::string, std::string>> one_hot;
  for (const auto& [key, kind] : common) {
    if (kind != Kind::kString) continue;
    std::set<std::string> seen;
    for (const auto& row : values)
      if (const auto it = row.find(key); it != row.end()) seen.insert(it->second->value);
    for (const auto& value : seen) {
      one_hot.emplace_back(key, value);
      table.columns.push_back(key + "_" + value);
      table.column_types.push_back(ReferenceDecisionColumnType::kBool);
    }
  }
  if (one_hot.empty())
    throw std::invalid_argument("the decision point has no string attribute to encode");
  std::vector<std::string> numeric;
  for (const auto& [key, kind] : common) {
    if (kind != Kind::kNumber) continue;
    bool any = false, integral = true;
    for (const auto& row : values) {
      const auto it = row.find(key);
      if (it == row.end()) {
        integral = false;
        continue;
      }
      any = true;
      if (it->second->kind != AttributeKind::kInt) integral = false;
    }
    if (!any) continue;
    numeric.push_back(key);
    table.columns.push_back(key);
    table.column_types.push_back(integral ? ReferenceDecisionColumnType::kInt64
                                          : ReferenceDecisionColumnType::kFloat64);
  }

  for (std::size_t row = 0; row < observations.size(); ++row) {
    std::vector<std::optional<double>> cells;
    for (const auto& [key, value] : one_hot) {
      const auto it = values[row].find(key);
      cells.push_back(it != values[row].end() && it->second->value == value ? 1.0 : 0.0);
    }
    for (const auto& key : numeric) {
      const auto it = values[row].find(key);
      cells.push_back(it == values[row].end() ? std::nullopt
                                              : parse_number(it->second->value));
    }
    table.rows.push_back(std::move(cells));
    const auto& label = observations[row].label;
    auto found = std::find(table.classes.begin(), table.classes.end(), label);
    if (found == table.classes.end()) {
      table.classes.push_back(label);
      found = table.classes.end() - 1;
    }
    table.targets.push_back(static_cast<std::size_t>(found - table.classes.begin()));
  }
  return table;
}

}  // namespace minera
