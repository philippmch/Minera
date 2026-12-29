#include "minera/activity_alias.hpp"
#include "minera/trie.hpp"
#include "minera/trie_sources.hpp"

#include "minera/dataframe_validation.hpp"
#include "minera/frame_keys.hpp"
#include "coded_columns.hpp"
#include "polars_case_rows.hpp"
#include "frame_key_column.hpp"
#include "python_scalar.hpp"
#include "python_str_set.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_stream_cases.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <unordered_set>

namespace minera {
namespace {

std::string event_label(const Event& event, std::string_view key) {
  if (activity_alias_key(key) || key == "concept:name") {
    return event.activity;
  }
  if (const auto* value = event.attribute(key)) return *value;
  // Missing custom attributes remain a deterministic empty label.  This also
  // mirrors Event::activity, which is allowed to be empty in native logs.
  return {};
}

// Children keep the order in which their labels are first seen, walking the
// traces in log order, as the reference trie does.
TrieNode* child_for(TrieNode& node, std::string label) {
  for (auto& child : node.children) {
    if (child.label == label) return &child;
  }
  node.children.push_back(TrieNode{std::move(label), {}, node.depth + 1, false});
  return &node.children.back();
}

// Round KF (observed black-box): pm4py's log_to_trie walks its variants in
// the order list(variants) gives: a dict of tuples (the log's first trace of
// each variant holding its objects) for an EventLog or EventStream, a set
// built from that dict's keys for a DataFrame or LazyFrame (CPython 3.11's
// set order, a str hashed as under PYTHONHASHSEED=0). A child is matched by
// == on the objects (int 2, float 2.0 and True... alike, str '2' apart) and
// keeps the object of the variant that created it, so its label is that
// object's str().
struct WalkCell {
  std::string key;    // python::identity: one key per class of == objects
  std::string label;  // str() of the object
  std::optional<std::uint64_t> hash;  // hash(); nullopt where it is not modelled
  bool nan = false;  // NaN (NaT): == never holds, so it starts a new child
};
using WalkVariant = std::vector<WalkCell>;

std::optional<std::uint64_t> walk_hash(const python::Scalar& value) {
  using Kind = python::Scalar::Kind;
  switch (value.kind) {
    case Kind::kText: return detail::python_str_hash_seed0(value.text);
    case Kind::kBool:
    case Kind::kInt:
    case Kind::kFloat: return python::numeric_hash(value);
    default: return std::nullopt;
  }
}

WalkCell walk_cell(const python::Scalar& value) {
  return {python::identity(value), python::str(value), walk_hash(value)};
}

// CPython's tuple hash (xxHash-based, 3.8+) over the items' hashes.
std::optional<std::uint64_t> walk_tuple_hash(const WalkVariant& variant) {
  constexpr std::uint64_t kPrime1 = 11400714785074694791ULL;
  constexpr std::uint64_t kPrime2 = 14029467366897019727ULL;
  constexpr std::uint64_t kPrime5 = 2870177450012600261ULL;
  std::uint64_t acc = kPrime5;
  for (const auto& cell : variant) {
    if (!cell.hash) return std::nullopt;
    acc += *cell.hash * kPrime2;
    acc = (acc << 31) | (acc >> 33);
    acc *= kPrime1;
  }
  acc += static_cast<std::uint64_t>(variant.size()) ^ (kPrime5 ^ 3527539ULL);
  if (acc == ~std::uint64_t(0)) return 1546275796ULL;
  return acc;
}

// list(set(keys)) for distinct keys added one at a time in `hashes`' order.
std::vector<std::size_t> distinct_set_order(const std::vector<std::uint64_t>& hashes) {
  struct Slot {
    std::size_t index = 0;
    std::uint64_t hash = 0;
    bool used = false;
  };
  const auto insert = [](std::vector<Slot>& table, Slot entry) {
    const std::size_t mask = table.size() - 1;
    std::uint64_t perturb = entry.hash;
    std::size_t i = static_cast<std::size_t>(entry.hash) & mask;
    while (true) {
      const std::size_t probes = i + 9 <= mask ? 9 : 0;
      for (std::size_t j = i; j <= i + probes; ++j)
        if (!table[j].used) {
          table[j] = entry;
          return;
        }
      perturb >>= 5;
      i = (i * 5 + 1 + static_cast<std::size_t>(perturb)) & mask;
    }
  };
  std::vector<Slot> table(8);
  std::size_t used = 0;
  for (std::size_t index = 0; index < hashes.size(); ++index) {
    insert(table, {index, hashes[index], true});
    if (++used * 5 < (table.size() - 1) * 3) continue;
    std::size_t size = 8;
    while (size <= used * 4) size <<= 1;
    std::vector<Slot> grown(size);
    for (const auto& slot : table)
      if (slot.used) insert(grown, slot);
    table = std::move(grown);
  }
  std::vector<std::size_t> order;
  for (const auto& slot : table)
    if (slot.used) order.push_back(slot.index);
  return order;
}

struct WalkNode {
  std::string key;
  TrieNode node;
  std::vector<std::unique_ptr<WalkNode>> children;
};

TrieNode walk_finish(WalkNode& walk) {
  TrieNode out = std::move(walk.node);
  out.children.clear();
  for (auto& child : walk.children) out.children.push_back(walk_finish(*child));
  return out;
}

// `cases`: each case's variant in the dict's order of insertion (the first
// case of a variant holds its objects).
TrieModel walk_variants(const std::vector<WalkVariant>& cases, bool as_set, const TrieOptions& options) {
  std::vector<WalkVariant> variants;
  std::unordered_map<std::string, std::size_t> seen;
  TrieModel result;
  result.input_traces = cases.size();
  for (const auto& variant : cases) {
    if (options.max_path_length && variant.size() > *options.max_path_length) result.truncated = true;
    std::string key;
    for (const auto& cell : variant) {
      key += cell.key;
      key += '\x1e';
    }
    if (seen.try_emplace(std::move(key), variants.size()).second) variants.push_back(variant);
  }
  std::vector<std::size_t> order(variants.size());
  for (std::size_t i = 0; i < order.size(); ++i) order[i] = i;
  if (as_set) {
    std::vector<std::uint64_t> hashes;
    for (const auto& variant : variants) {
      const auto hash = walk_tuple_hash(variant);
      if (!hash) break;
      hashes.push_back(*hash);
    }
    if (hashes.size() == variants.size()) order = distinct_set_order(hashes);
  }
  WalkNode root;
  for (const auto index : order) {
    const auto& variant = variants[index];
    const std::size_t length = std::min(variant.size(), options.max_path_length.value_or(variant.size()));
    WalkNode* node = &root;
    for (std::size_t i = 0; i < length; ++i) {
      WalkNode* next = nullptr;
      for (auto& child : node->children)
        if (!variant[i].nan && child->key == variant[i].key) {
          next = child.get();
          break;
        }
      if (!next) {
        auto fresh = std::make_unique<WalkNode>();
        fresh->key = variant[i].key;
        fresh->node.label = variant[i].label;
        fresh->node.depth = node->node.depth + 1;
        next = fresh.get();
        node->children.push_back(std::move(fresh));
      }
      node = next;
      if (i + 1 == length && !node->node.final) {
        node->node.final = true;
        ++result.distinct_variants;
      }
    }
  }
  result.root = walk_finish(root);
  const auto count_nodes = [&](const auto& self, const TrieNode& node) -> std::size_t {
    std::size_t count = 1;
    for (const auto& child : node.children) count += self(self, child);
    return count;
  };
  result.node_count = count_nodes(count_nodes, result.root);
  return result;
}

// An XES upload's read_xes frame: np.unique's case slices in frame order.
std::optional<TrieModel> xes_frame_trie(const EventLog& log, const std::string& key, const TrieOptions& options) {
  if (!detail::xes_upload_frame(log)) return std::nullopt;
  const auto column = frame_times::activity_column(key);
  // Only the two columns read are framed (round LV).
  const frame_times::Frame frame(log, {column, "case:concept:name"});
  if (!frame.has(column)) return std::nullopt;
  const auto cases = detail::xes_frame_route_column(frame, "case:concept:name");
  const auto activities = detail::xes_frame_route_column(frame, column);
  std::vector<WalkVariant> variants;
  for (const auto& [first, count] : detail::xes_frame_case_slices(cases)) {
    WalkVariant variant;
    for (std::size_t row = first; row < first + count && row < activities.cells.size(); ++row)
      variant.push_back(walk_cell(activities.cells[row]));
    variants.push_back(std::move(variant));
  }
  return walk_variants(variants, true, options);
}

// A cell of a frame's (format_dataframe's) log: `label` is the cell's str()
// and `type` its Python type ("" for a str); a CSV column holds one type.
WalkCell typed_cell(const std::string& label, const std::string& type) {
  if (type.empty()) return {"s:" + label, label, detail::python_str_hash_seed0(label)};
  python::Scalar value;
  if (type == "int") {
    value.kind = python::Scalar::Kind::kInt;
    value.negative = !label.empty() && label[0] == '-';
    value.digits = value.negative ? label.substr(1) : label;
  } else if (type == "float") {
    value = python::real(std::strtod(label.c_str(), nullptr));
  } else if (type == "bool") {
    value = python::boolean(label == "True");
  } else {
    return {type + ":" + label, label, std::nullopt};  // dates and the rest
  }
  return {python::identity(value), label, walk_hash(value)};
}

}  // namespace

namespace {

// The variants of a CSV frame whose activity column holds a text in every row,
// each once in the order the cases first take it. Read as numbers: a copy of
// each case's labels took 12 GB on 6.8 million events (round PN).
std::optional<std::vector<WalkVariant>> plain_text_variants(const EventLog& log, const std::string& key) {
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
  const auto coded = detail::coded_columns(log, {key});
  if (!coded) return std::nullopt;
  const auto& column = coded->at(key);
  if (column.times || column.cases || column.missing || column.values.empty()) return std::nullopt;
  std::vector<WalkCell> cells;
  for (const auto& value : column.values) {
    if (value.kind != python::Scalar::Kind::kText) return std::nullopt;
    cells.push_back(typed_cell(value.text, {}));
  }
  std::vector<WalkVariant> variants;
  std::unordered_set<std::string_view> seen;
  for (std::size_t t = 0; t + 1 < coded->case_rows.size(); ++t) {
    const auto first = coded->case_rows[t], count = coded->case_rows[t + 1] - first;
    const std::string_view way = count == 0 ? std::string_view() : std::string_view(reinterpret_cast<const char*>(column.codes.data() + first), count * sizeof(std::uint32_t));
    if (!seen.insert(way).second) continue;
    auto& variant = variants.emplace_back();
    variant.reserve(count);
    for (std::size_t row = first; row < first + count; ++row) variant.push_back(cells[column.codes[row]]);
  }
  return variants;
}

TrieModel discover_trie_impl(const EventLog& log, const TrieOptions& requested, bool dict_order) {
  // Round CR: pm4py's discover_prefix_tree checks an upload's frame column
  // (check_pandas_dataframe_columns: a column the frame lacks, then one of
  // another dtype than str, then a gap) and keys the trie by its cells; a
  // max_path_length of 0 leaves the root alone (observed black-box).
  auto options = requested;
  std::optional<FrameKeyedActivities> keyed;
  if (log.dataframe_columns) {
    const std::string key = activity_alias_key(options.activity_key) ? std::string("concept:name") : options.activity_key;
    const auto columns = frame_keys(log, FrameKeyScope::kDataFrame);
    // Round KF: an EventStream session has no column checks; each event
    // reads its own key (KeyError where the frame lacks the column).
    if (!columns.contains(key)) {
      if (dict_order) throw std::invalid_argument(detail::xes_batch_key_error(key));
      throw std::invalid_argument("the specified activity column is not contained in the dataframe. Available columns: " +
                                  dataframe_available_columns({columns.begin(), columns.end()}));
    }
    if (const auto variants = plain_text_variants(log, key)) {
      auto model = walk_variants(*variants, !dict_order, options);
      model.input_traces = log.traces.size();
      return model;
    }
    keyed = frame_keyed_activities(log, key, FrameKeyScope::kDataFrame);
    if (keyed) {
      if (const auto error = frame_activity_column_error(*keyed); !error.empty() && !dict_order)
        throw std::invalid_argument(error);
      options.activity_key = "concept:name";
    }
  }
  const auto& source = keyed ? keyed->log : log;
  if (log.dataframe_columns) {
    const std::string key = activity_alias_key(requested.activity_key) ? std::string("concept:name") : requested.activity_key;
    if (auto xes = xes_frame_trie(log, key, options)) return std::move(*xes);
    std::vector<WalkVariant> variants;
    for (std::size_t t = 0; t < source.traces.size(); ++t) {
      WalkVariant variant;
      for (std::size_t e = 0; e < source.traces[t].events.size(); ++e) {
        const auto& event = source.traces[t].events[e];
        const bool typed = keyed && t < keyed->types.size() && e < keyed->types[t].size();
        if (typed && keyed->missing[t][e]) {
          // A stream's NaN: a float64 column's cells are objects of their
          // own, a str or object column's gaps one shared NaN (NaT); the
          // variants dict merges tuples holding the same object, == never
          // holds in the walk.
          const bool own = keyed->column && *keyed->column == DataFrameColumnType::kFloat64;
          variant.push_back({own ? "nan#" + std::to_string(t) + "#" + std::to_string(e) : std::string("nan#shared"),
                             event.activity, std::nullopt, true});
          continue;
        }
        variant.push_back(typed_cell(event_label(event, options.activity_key), typed ? keyed->types[t][e] : std::string()));
      }
      variants.push_back(std::move(variant));
    }
    return walk_variants(variants, !dict_order, options);
  }

  TrieModel result;
  result.root.label.clear();
  result.root.depth = 0;
  result.root.final = false;
  result.input_traces = source.traces.size();

  for (const auto& trace : source.traces) {
    const std::size_t limit = options.max_path_length.value_or(trace.events.size());
    const std::size_t length = std::min(limit, trace.events.size());
    if (length < trace.events.size()) result.truncated = true;
    if (length == 0) continue;

    TrieNode* node = &result.root;
    for (std::size_t index = 0; index < length; ++index) {
      node = child_for(*node, event_label(trace.events[index],
                                          options.activity_key));
    }
    if (!node->final) {
      node->final = true;
      ++result.distinct_variants;
    }
  }

  const auto count_nodes = [&](const auto& self, const TrieNode& node)
      -> std::size_t {
    std::size_t count = 1;
    for (const auto& child : node.children) count += self(self, child);
    return count;
  };
  result.node_count = count_nodes(count_nodes, result.root);

  return result;
}

}  // namespace

TrieModel discover_trie(const EventLog& log, const TrieOptions& options) {
  return discover_trie_impl(log, options, false);
}

TrieModel discover_trie_stream(const EventLog& log, const TrieOptions& options) {
  return discover_trie_impl(log, options, true);
}

std::optional<TrieModel> discover_trie_xes_stream(const EventLog& log, const TrieOptions& options) {
  // Round KF: pm4py's log_to_trie on an XES upload's EventStream glues it
  // back into an EventLog (KeyError 'case:concept:name' for an event without
  // one), then walks the variants dict in its order (no set): each event's
  // legacy object, KeyError where the event lacks the key.
  const auto glued = detail::xes_stream_log(log);
  if (!glued) return std::nullopt;
  const auto key = detail::xes_stream_key(options.activity_key, "activity", "concept:name");
  std::vector<WalkVariant> variants;
  for (const auto& rows : glued->cases) {
    WalkVariant variant;
    for (const auto at : rows) {
      const auto& row = glued->rows[at];
      const auto cell = detail::xes_stream_event_cell(row, key);
      using State = LegacyDeclareCell::State;
      if (cell.state == State::kAbsent) throw std::invalid_argument(detail::xes_batch_key_error(key));
      if (cell.state != State::kValue) return std::nullopt;
      const bool nan = cell.value.kind == python::Scalar::Kind::kFloat && std::isnan(cell.value.real);
      variant.push_back({detail::xes_stream_object_key(cell.value, &row.event), python::str(cell.value), std::nullopt, nan});
    }
    variants.push_back(std::move(variant));
  }
  return walk_variants(variants, false, options);
}

TrieModel discover_trie(const LazyEventTable& frame, const TrieOptions& options, bool xes_polars_strings) {
  // Round KF: pm4py's Polars variants (sorted by case and timestamp) put in
  // a set, each cell the object Polars gives back.
  const auto rows = detail::polars_case_rows(frame, options.activity_key, xes_polars_strings);
  const auto& column = rows.table.columns[rows.activity_at];
  std::vector<WalkVariant> variants;
  for (const auto& members : rows.cases) {
    WalkVariant variant;
    for (const auto row : members) {
      const auto& field = rows.table.rows[row][rows.activity_at];
      variant.push_back(walk_cell(rows.activity_text && field ? python::text(field->value)
                                                              : detail::frame_key_cell(field ? &*field : nullptr, column)));
    }
    variants.push_back(std::move(variant));
  }
  return walk_variants(variants, true, options);
}

}  // namespace minera
