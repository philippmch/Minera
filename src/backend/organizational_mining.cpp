#include "minera/activity_alias.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/organizational_sna_everyday.hpp"

#include "coded_columns.hpp"
#include "frame_cells.hpp"
#include "numpy_object_sort.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <mutex>
#include <numeric>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <unordered_map>
#include <utility>
#include <vector>

namespace minera {
namespace {

constexpr std::size_t kHardResources = 10000;
constexpr std::size_t kHardEdges = 1000000;
constexpr std::size_t kHardGap = 10000;

using Pair = std::pair<std::size_t, std::size_t>;

std::string selected_value(const Event& event, const std::string& key,
                           bool resource) {
  if (resource && (key.empty() || key == "org:resource" || key == "resource"))
    return event.resource;
  if (!resource && (key.empty() || key == "concept:name" || activity_alias_key(key)))
    return event.activity;
  if (const auto* value = event.attribute(key)) return *value;
  return {};
}

// Reads one event's value of a key: the classic selectors above, or on the
// DataFrame path the frame's typed cell (nullopt for a missing value).
using Selector = std::function<std::optional<std::string>(
    const Trace&, const Event&, const std::string&, bool)>;

bool handover_variant(OrganizationalSnaVariant variant) {
  return variant == OrganizationalSnaVariant::kHandover ||
         variant == OrganizationalSnaVariant::kHandoverPandas;
}
bool subcontracting_variant(OrganizationalSnaVariant variant) {
  return variant == OrganizationalSnaVariant::kSubcontracting ||
         variant == OrganizationalSnaVariant::kSubcontractingPandas;
}

bool case_id_variant(OrganizationalSnaVariant variant) {
  return variant == OrganizationalSnaVariant::kHandoverPandas ||
         variant == OrganizationalSnaVariant::kWorkingTogetherPandas ||
         variant == OrganizationalSnaVariant::kSubcontractingPandas;
}

bool default_case_id_attribute(const std::string& key) {
  return key.empty() || key == "case_id" || key == "case:id" ||
         key == "case:concept:name";
}

std::optional<std::string> selected_case_id(const Trace& trace,
                                            const Event& event,
                                            const std::string& key) {
  if (default_case_id_attribute(key))
    return trace.case_id.empty() ? event.case_id : trace.case_id;
  if (const auto* value = trace.attribute(key)) return *value;
  if (const auto* value = event.attribute(key)) return *value;
  return std::nullopt;
}

// The log's rows trace by trace.
std::vector<FrameRow> trace_rows(const EventLog& log) {
  std::vector<FrameRow> rows;
  rows.reserve(log.event_count());
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) rows.push_back({trace, event});
  return rows;
}

// nullopt: the log's own traces are the groups (a copy of them cost a copy
// of the whole log, 2.4 GB of Road Traffic Fines' framed log; round LS).
std::optional<std::vector<Trace>> regroup_traces(const EventLog& log,
                                                 const std::string& case_id_attribute,
                                                 bool frame) {
  if (frame ? case_id_attribute == "case:concept:name"
            : default_case_id_attribute(case_id_attribute))
    return std::nullopt;
  std::vector<Trace> grouped;
  std::unordered_map<std::string, std::size_t> positions;
  // A frame's groupby keeps each group's rows in the frame's row order (an
  // XES upload's file order, where a case column other than the traces'
  // names gathers rows of several traces; round BG).
  for (const auto& row : frame ? frame_rows(log) : trace_rows(log)) {
    const auto& trace = row.trace;
    const auto& event = row.event;
    std::optional<std::string> case_id;
    if (frame) {
      // groupby leaves out the rows whose key is NaN.
      const auto value = frame_value(log, trace, event, case_id_attribute, FrameKeyScope::kDataFrame);
      if (value.missing()) continue;
      case_id = value.text;
    } else {
      case_id = selected_case_id(trace, event, case_id_attribute);
    }
    if (!case_id)
      throw std::invalid_argument(
          "organizational SNA case selector is missing: " +
          case_id_attribute);
    auto [it, inserted] = positions.emplace(*case_id, grouped.size());
    if (inserted) grouped.push_back(Trace{*case_id, {}, {}});
    grouped[it->second].events.push_back(event);
  }
  for (auto& trace : grouped)
    for (auto& event : trace.events) event.case_id = trace.case_id;
  return grouped;
}

void emit_edges(const std::map<Pair, double>& weights,
                OrganizationalSnaResult& result,
                std::size_t max_edges) {
  for (const auto& [pair, weight] : weights) {
    if (result.edges.size() >= max_edges) {
      result.diagnostics.output_truncated = true;
      break;
    }
    if (std::isinf(weight)) continue;
    result.edges.push_back({pair.first, pair.second, weight});
  }
}

// sorted() over a column's distinct values, as every SNA variant but the
// joint-activities pandas one sorts its resources: Python's TypeError of
// the first comparison it cannot make. pm4py sorts a set, whose order
// follows the hash seed (any pair of unorderable types can come first);
// Minera sorts the values in their first appearance. A NaN cell is a float;
// a datetime column's NaT orders with nothing and never raises; an object
// column's dates are datetime.datetime (round BC, observed black-box).
void require_sortable(const std::vector<python::Scalar>& values, bool object_column) {
  std::vector<python::Scalar> distinct;
  std::set<std::string> seen;
  for (const auto& value : values)
    if (seen.insert(python::identity(value)).second) distinct.push_back(value);
  try {
    python::sort(distinct, [](const python::Scalar& a, const python::Scalar& b) { return python::less(a, b); });
  } catch (const python::TypeError& error) {
    throw std::invalid_argument(
        "TypeError: " + column_type_error(error.what(), object_column ? std::optional(DataFrameColumnType::kObject)
                                                                      : std::nullopt));
  }
}

// The handover, working-together and subcontracting pandas variants group
// the cases' resource sequences (one tuple a case, the cases in the case
// column's sorted order) and sort the distinct ones with numpy's argsort,
// which compares tuples as Python does (the first unequal items decide; a
// missing cell is NaN). When a comparison raises, pandas sorts them again
// position by position, each position an ordered Categorical, which fails
// when a position's values (NaN left out; text sorts apart from the rest)
// hold a date beside a number (round BC, observed black-box).
void require_sortable_variants(const std::vector<std::vector<python::Scalar>>& sequences) {
  std::vector<const std::vector<python::Scalar>*> distinct;
  std::set<std::vector<std::string>> seen;
  for (const auto& sequence : sequences) {
    std::vector<std::string> identity;
    for (const auto& value : sequence) identity.push_back(python::identity(value));
    if (seen.insert(std::move(identity)).second) distinct.push_back(&sequence);
  }
  const auto tuple_compare = [&](std::size_t x, std::size_t y) {
    const auto& a = *distinct[x];
    const auto& b = *distinct[y];
    for (std::size_t i = 0; i < std::min(a.size(), b.size()); ++i)
      if (!python::equal(a[i], b[i])) return python::compare(a[i], b[i]);
    return a.size() < b.size() ? -1 : a.size() > b.size() ? 1 : 0;
  };
  try {
    (void)detail::numpy_object_quick_argsort(distinct.size(), tuple_compare);
    return;
  } catch (const python::TypeError&) {
  }
  std::size_t longest = 0;
  for (const auto* sequence : distinct) longest = std::max(longest, sequence->size());
  for (std::size_t position = 0; position < longest; ++position) {
    std::vector<python::Scalar> values;
    std::set<std::string> present;
    for (const auto* sequence : distinct)
      if (position < sequence->size() && !python::is_missing((*sequence)[position]) &&
          present.insert(python::identity((*sequence)[position])).second)
        values.push_back((*sequence)[position]);
    try {
      (void)python::safe_sort_order(values);
    } catch (const python::TypeError&) {
      throw std::invalid_argument(
          "TypeError: 'values' is not ordered, please explicitly specify the categories order by passing in a "
          "categories argument.");
    }
  }
}

// The Resources view's network on a log with more people than it can draw
// (BPIC 2013 incidents: 1,440) keeps the ones with the most events, their
// ties weighed over the whole log; the reference route refuses.
struct KeptResources {
  std::size_t all = 0;
  bool most_active = false;
};
KeptResources kept_resources(std::size_t all, const OrganizationalSnaOptions& options, bool skip_missing_resources) {
  // Round OM: also of an organization of tens of thousands (a log of 25,000
  // people was refused above kHardResources).
  const bool most_active = skip_missing_resources && all > options.max_resources;
  if (all > options.max_resources && !most_active)
    throw std::invalid_argument("organizational SNA resource bound exceeded");
  return {all, most_active};
}

// The places of the `count` resources with the most events, ascending.
std::vector<std::size_t> most_active_resources(const std::vector<std::string>& resources,
                                               const std::unordered_map<std::string, std::size_t>& event_counts,
                                               std::size_t count) {
  std::vector<std::size_t> events(resources.size(), 0);
  for (std::size_t i = 0; i < resources.size(); ++i)
    if (const auto found = event_counts.find(resources[i]); found != event_counts.end()) events[i] = found->second;
  std::vector<std::size_t> ranked(resources.size());
  std::iota(ranked.begin(), ranked.end(), std::size_t{0});
  std::stable_sort(ranked.begin(), ranked.end(), [&](std::size_t a, std::size_t b) { return events[a] > events[b]; });
  if (ranked.size() > count) ranked.resize(count);
  std::sort(ranked.begin(), ranked.end());
  return ranked;
}

// The network of these weights: normalized where asked for, cut to the
// resources kept and to the edge bound.
OrganizationalSnaResult finished_network(OrganizationalSnaResult result, std::map<Pair, double> weights,
                                         std::unordered_map<std::string, std::size_t>& event_counts,
                                         const OrganizationalSnaOptions& options, const KeptResources& kept) {
  if (options.metric_normalization) {
    // np.max over the absolute weights is NaN when any weight is NaN, and
    // the reference then skips normalization (NaN > 0 is false).
    double maximum = 0.0;
    for (const auto& [pair, weight] : weights) {
      (void)pair;
      if (std::isnan(weight)) { maximum = 0.0; break; }
      maximum = std::max(maximum, std::abs(weight));
    }
    if (maximum > 0.0)
      for (auto& [pair, weight] : weights) { (void)pair; weight /= maximum; }
  }
  if (kept.most_active) {
    const auto ranked = most_active_resources(result.resources, event_counts, options.max_resources);
    std::vector<std::size_t> shown(result.resources.size(), result.resources.size());
    std::vector<std::string> kept;
    for (const auto index : ranked) {
      shown[index] = kept.size();
      kept.push_back(result.resources[index]);
    }
    std::map<Pair, double> kept_weights;
    for (const auto& [pair, weight] : weights)
      if (shown[pair.first] < kept.size() && shown[pair.second] < kept.size())
        kept_weights.emplace(Pair{shown[pair.first], shown[pair.second]}, weight);
    result.resources = std::move(kept);
    weights = std::move(kept_weights);
    result.diagnostics.resource_count = result.resources.size();
    result.diagnostics.output_truncated = true;
  }
  // Every reference SNA variant takes np.max over the connection values and
  // raises ValueError ("zero-size array to reduction operation maximum which
  // has no identity") when there is no connection. The empty network stays
  // available, reported as not computed, as other reference exceptions are.
  if (weights.empty()) {
    result.diagnostics.computed = false;
    result.diagnostics.message =
        "the reference raises ValueError: zero-size array to reduction operation "
        "maximum which has no identity (no connections)";
    return result;
  }
  emit_edges(weights, result, options.max_edges);
  result.diagnostics.edge_count = result.edges.size();
  result.diagnostics.computed = true;
  result.diagnostics.message =
      kept.most_active
          ? "showing the " + std::to_string(result.resources.size()) +
                " resources with the most events out of " + std::to_string(kept.all)
          : result.diagnostics.output_truncated
                ? "edge safety bound applied"
                : (result.resources.empty() ? "no resources" : "ok");
  return result;
}

// The resource of every event of an upload's frame as a number, case after
// case (round NQ): the frame view of 3.1 million events, a cell and a text
// for each, took 6.7 s and gigabytes to count who follows whom.
struct NumberedResources {
  static constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();
  std::vector<std::string> names;  // sorted
  std::vector<std::uint32_t> of_event;
  std::vector<std::size_t> starts;  // of each case, and the end
};

// nullopt unless `key` is a column of text the frame reads as it stands, and
// `gaps` or every event has a resource: the frame view names what pm4py
// raises on the others.
std::optional<NumberedResources> numbered_resources(const EventLog& log, const std::string& key, bool gaps) {
  if (!log.dataframe_columns || key == "concept:name" || key == "time:timestamp" || key.starts_with("case:"))
    return std::nullopt;
  const auto& frame = *log.dataframe_columns;
  const DataFrameColumn* column = nullptr;
  for (const auto& candidate : frame.columns)
    if (candidate.key == key) {
      if (column) return std::nullopt;
      column = &candidate;
    }
  if (!column || column->type != DataFrameColumnType::kString) return std::nullopt;
  const bool own_field = frame.csv_text && column->role == FirstClassAttributeRole::kResource;
  if (frame.csv_text && !own_field) return std::nullopt;

  NumberedResources result;
  result.starts.reserve(log.traces.size() + 1);
  result.starts.push_back(0);
  for (const auto& trace : log.traces) result.starts.push_back(result.starts.back() + trace.events.size());
  result.of_event.assign(result.starts.back(), NumberedResources::kNone);

  // Each part numbers the names it meets by itself.
  struct Part {
    std::size_t first = 0, last = 0;
    std::vector<std::string> names;
    bool fits = true;
  };
  std::mutex mutex;
  std::vector<Part> parts;
  detail::in_parallel_parts(log.traces.size(), 20000, [&](std::size_t first, std::size_t last) {
    Part part{first, last, {}, true};
    std::unordered_map<std::string, std::uint32_t> numbers;
    const auto number = [&](const std::string& text, const auto& cell) {
      const auto known = numbers.find(text);
      if (known != numbers.end()) return known->second;
      const auto value = frame_attribute_value(cell());
      auto own = NumberedResources::kNone;
      if (value.value_class == FrameValueClass::kText) {
        own = static_cast<std::uint32_t>(part.names.size());
        part.names.push_back(value.text);
      } else if (!value.missing()) {
        part.fits = false;
      }
      numbers.emplace(text, own);
      return own;
    };
    for (std::size_t t = first; t < last && part.fits; ++t) {
      std::size_t at = result.starts[t];
      for (const auto& event : log.traces[t].events) {
        auto own = NumberedResources::kNone;
        if (event.activity_source_key == key) {
          part.fits = false;
        } else if (own_field) {
          if (event.resource_state == FirstClassAttributeState::kPresent && !event.resource.empty())
            own = number(event.resource, [&] { return csv_dataframe_cell(*column, event.resource); });
        } else if (const auto cell = dataframe_event_cell(frame, *column, event)) {
          const auto value = frame_attribute_value(*cell);
          if (value.value_class == FrameValueClass::kText) own = number(value.text, [&] { return *cell; });
          else if (!value.missing()) part.fits = false;
        }
        if (own == NumberedResources::kNone && !gaps) part.fits = false;
        result.of_event[at++] = own;
      }
    }
    const std::lock_guard<std::mutex> lock(mutex);
    parts.push_back(std::move(part));
  });
  std::set<std::string> names;
  for (const auto& part : parts) {
    if (!part.fits) return std::nullopt;
    names.insert(part.names.begin(), part.names.end());
  }
  result.names.assign(names.begin(), names.end());
  for (const auto& part : parts) {
    std::vector<std::uint32_t> places;
    places.reserve(part.names.size());
    for (const auto& name : part.names)
      places.push_back(static_cast<std::uint32_t>(
          std::lower_bound(result.names.begin(), result.names.end(), name) - result.names.begin()));
    for (std::size_t e = result.starts[part.first]; e < result.starts[part.last]; ++e)
      if (result.of_event[e] != NumberedResources::kNone) result.of_event[e] = places[result.of_event[e]];
  }
  return result;
}

// Who hands work to whom (the handover variant without distance decay): each
// event and the one after it in its case, by the share of all such pairs.
OrganizationalSnaResult numbered_handovers(const EventLog& log, const NumberedResources& resources,
                                           const OrganizationalSnaOptions& options, bool skip_missing_resources) {
  OrganizationalSnaResult result;
  result.variant = options.variant;
  result.directed = true;
  result.diagnostics.trace_count = log.trace_count();
  result.diagnostics.event_count = resources.of_event.size();
  const auto kept = kept_resources(resources.names.size(), options, skip_missing_resources);
  result.resources = resources.names;
  result.diagnostics.resource_count = result.resources.size();

  std::vector<std::size_t> events(resources.names.size());
  for (const auto own : resources.of_event)
    if (own != NumberedResources::kNone) ++events[own];
  std::unordered_map<std::string, std::size_t> event_counts;
  for (std::size_t i = 0; i < events.size(); ++i) event_counts.emplace(resources.names[i], events[i]);

  // A resource's followers: a row of counts where there are few resources.
  const std::size_t count = resources.names.size();
  const bool table = count <= 2000;
  std::vector<std::size_t> counts(table ? count * count : 0);
  std::unordered_map<std::uint64_t, std::size_t> others;
  std::size_t pairs = 0;
  for (std::size_t t = 0; t + 1 < resources.starts.size(); ++t)
    for (std::size_t e = resources.starts[t]; e + 1 < resources.starts[t + 1]; ++e) {
      ++pairs;
      const std::size_t from = resources.of_event[e], to = resources.of_event[e + 1];
      if (from == NumberedResources::kNone || to == NumberedResources::kNone) continue;
      if (table) ++counts[from * count + to]; else ++others[from * count + to];
    }
  std::map<Pair, double> weights;
  const auto weigh = [&](std::size_t place, std::size_t times) {
    weights.emplace(Pair{place / count, place % count}, static_cast<double>(times) / static_cast<double>(pairs));
  };
  for (std::size_t place = 0; place < counts.size(); ++place)
    if (counts[place]) weigh(place, counts[place]);
  for (const auto& [place, times] : others) weigh(place, times);
  return finished_network(std::move(result), std::move(weights), event_counts, options, kept);
}

// Every case's resources (and activities) one after another as numbers: the
// place in the sorted names and 1, 0 for a missing one. So sequences compare
// as those of the names do, a missing one first.
struct CaseSequences {
  std::vector<std::uint32_t> resources, activities;
  std::vector<std::size_t> starts{0};  // of each case, and the end

  [[nodiscard]] std::size_t cases() const { return starts.size() - 1; }
  [[nodiscard]] std::span<const std::uint32_t> of_case(std::size_t i) const {
    return std::span(resources).subspan(starts[i], starts[i + 1] - starts[i]);
  }
};

// The weight of each two resources met, in a table where they are few.
class PairWeights {
 public:
  explicit PairWeights(std::size_t resources)
      : width_(resources <= 2000 ? resources : 0), table_(width_ * width_), met_(width_ * width_, 0) {}
  double& at(std::size_t from, std::size_t to) {
    if (!width_) return others_[{from, to}];
    met_[from * width_ + to] = 1;
    return table_[from * width_ + to];
  }
  [[nodiscard]] std::map<Pair, double> all() && {
    for (std::size_t place = 0; place < met_.size(); ++place)
      if (met_[place]) others_.emplace_hint(others_.end(), Pair{place / width_, place % width_}, table_[place]);
    return std::move(others_);
  }

 private:
  std::size_t width_;
  std::vector<double> table_;
  std::vector<char> met_;
  std::map<Pair, double> others_;
};

}  // namespace

namespace {
OrganizationalSnaResult discover_organizational_sna_impl(
    const EventLog& input, const OrganizationalSnaOptions& options, bool skip_missing_resources);
}  // namespace

OrganizationalSnaResult discover_organizational_sna(
    const EventLog& input, const OrganizationalSnaOptions& options) {
  return discover_organizational_sna_impl(input, options, false);
}

OrganizationalSnaResult discover_organizational_sna_skipping_missing_resources(
    const EventLog& input, const OrganizationalSnaOptions& options) {
  return discover_organizational_sna_impl(input, options, true);
}

namespace {
OrganizationalSnaResult discover_organizational_sna_impl(
    const EventLog& input, const OrganizationalSnaOptions& options, bool skip_missing_resources) {
  if (!std::isfinite(options.beta) || options.beta < 0.0 || options.beta > 1.0)
    throw std::invalid_argument("organizational SNA beta must be finite and in [0,1]");
  if (options.n == 0 || options.n > kHardGap)
    throw std::invalid_argument("organizational SNA n must be in [1,10000]");
  if (options.max_resources == 0 || options.max_resources > kHardResources)
    throw std::invalid_argument("organizational SNA max_resources safety bound exceeded");
  if (options.max_edges == 0 || options.max_edges > kHardEdges)
    throw std::invalid_argument("organizational SNA max_edges safety bound exceeded");
  if (!default_case_id_attribute(options.case_id_attribute) &&
      !case_id_variant(options.variant))
    throw std::invalid_argument(
        "organizational SNA case selector requires a handover, working-together, or subcontracting pandas variant");

  if (options.variant == OrganizationalSnaVariant::kHandover && options.beta == 0.0)
    if (const auto numbered = numbered_resources(input, options.resource_attribute, skip_missing_resources))
      return numbered_handovers(input, *numbered, options, skip_missing_resources);

  // A log read on the DataFrame path (CSV and XES uploads) is read as
  // pm4py reads its frame: keys are column names (no org:resource alias), a
  // key the frame lacks raises KeyError, cells are typed, and sorting the
  // resources (every variant but the joint-activities pandas one, which
  // drops NaN first) raises TypeError when text sits beside numbers or NaN
  // (observed black-box). A NaN cell is left out: pm4py keys each NaN cell
  // as its own resource (float identity), which no JSON name can tell apart.
  const bool frame = input.dataframe_columns != nullptr;
  std::optional<EventLog> frame_storage;
  const bool pandas = options.variant == OrganizationalSnaVariant::kHandoverPandas ||
                      options.variant == OrganizationalSnaVariant::kWorkingTogetherPandas ||
                      options.variant == OrganizationalSnaVariant::kSubcontractingPandas ||
                      options.variant == OrganizationalSnaVariant::kJointActivitiesPandas;
  const auto scope = pandas ? FrameKeyScope::kDataFrame : FrameKeyScope::kEventLog;
  const bool joint = options.variant == OrganizationalSnaVariant::kJointActivities ||
                     options.variant == OrganizationalSnaVariant::kJointActivitiesPandas;
  const bool drop_missing = options.variant == OrganizationalSnaVariant::kJointActivitiesPandas;
  // The rows of `log` below that stand for all rows, where the columns are
  // plain enough to be read as numbers (round PM): one of each resource (and
  // activity), with how many say the same.
  std::optional<detail::CodedColumns> coded;
  std::vector<detail::AlikeRows> alike;
  if (frame) {
    const auto keys = detail::frame_keys_of_log(input, scope);
    if (case_id_variant(options.variant)) {
      // These variants group the frame by the case column first, then
      // select the resource column of the groups (pandas' 'Column not
      // found'; round BC, observed black-box).
      require_frame_key(keys, options.case_id_attribute);
      if (!keys.contains(options.resource_attribute))
        throw std::invalid_argument("KeyError: 'Column not found: " + options.resource_attribute + "'");
    } else {
      require_frame_key(keys, options.resource_attribute);
      if (joint) require_frame_key(keys, options.activity_attribute);
    }
    // Only the three columns read here are framed (the whole frame of Road
    // Traffic Fines held its 16 columns per event: the network took 9 s and
    // 6 GB, and the memory it left behind ran a second visit out; round LS).
    const std::set<std::string> framed{options.resource_attribute, options.activity_attribute,
                                       options.case_id_attribute};
    if (!case_id_variant(options.variant) || options.case_id_attribute == "case:concept:name") {
      std::set<std::string> read{options.resource_attribute};
      if (joint) read.insert(options.activity_attribute);
      coded = detail::coded_columns(input, read);
      std::vector<const detail::CodedColumn*> columns;
      for (const auto& key : read) {
        if (!coded) break;
        const auto& column = coded->at(key);
        const bool gaps = drop_missing || (skip_missing_resources && key == options.resource_attribute);
        if (column.times || column.cases || !column.one_kind || (column.missing && !gaps)) coded.reset();
        else columns.push_back(&column);
      }
      if (coded) {
        alike = detail::alike_rows(*coded, columns);
        frame_storage = dataframe_frame_event_log(detail::log_of_rows(input, *coded, alike), framed);
      }
    }
    if (!frame_storage) frame_storage = dataframe_frame_event_log(input, framed);
  }
  const EventLog& log = frame ? *frame_storage : input;
  // A datetime column (an XES attribute holding only dates) keeps its
  // missing cells as pd.NaT, one object: pm4py counts them as one resource
  // (or activity) NaT in every variant but the joint-activities pandas one,
  // which drops them (round BC, observed black-box).
  const auto nat_cells = [&](const std::string& key) {
    return frame && !drop_missing && frame_column_type(log, key) == DataFrameColumnType::kDate;
  };
  const bool nat_resource = nat_cells(options.resource_attribute);
  const bool nat_activity = joint && nat_cells(options.activity_attribute);
  // Resources and activities are separate dicts to pm4py.
  FrameNames frame_names, frame_activity_names;
  const Selector select = [&](const Trace& trace, const Event& event, const std::string& key,
                              bool resource) -> std::optional<std::string> {
    if (frame) {
      const auto value = frame_value(log, trace, event, key, scope);
      if (value.missing()) {
        if (resource ? nat_resource : nat_activity) return std::string("NaT");
        return std::nullopt;
      }
      return (resource ? frame_names : frame_activity_names).name(value);
    }
    auto value = selected_value(event, key, resource);
    if (value.empty()) return std::nullopt;
    return value;
  };
  if (frame) {
    const auto cell = [&](const Trace& trace, const Event& event, const std::string& key) {
      return frame_scalar(log, trace, event, key, scope);
    };
    // A missing cell sorts as NaN, except a datetime column's NaT, which
    // orders with nothing.
    const auto sorted_cell = [&](const std::optional<python::Scalar>& value, const std::string& key)
        -> std::optional<python::Scalar> {
      if (value) return value;
      if (frame_column_type(log, key) == DataFrameColumnType::kDate) return std::nullopt;
      return python::real(std::numeric_limits<double>::quiet_NaN());
    };
    if (case_id_variant(options.variant) &&
        frame_column_type(log, options.resource_attribute) != DataFrameColumnType::kDate) {
      // A datetime column's Timestamps and NaT always compare.
      std::vector<std::vector<python::Scalar>> case_keys;
      std::vector<python::Scalar> resources;
      for (const auto& row : frame_rows(log))
        if (const auto case_cell = frame_row_scalar(log, row.trace, row.event, options.case_id_attribute)) {
          case_keys.push_back({*case_cell});
          resources.push_back(cell(row.trace, row.event, options.resource_attribute)
                                  .value_or(python::real(std::numeric_limits<double>::quiet_NaN())));
        }
      std::vector<std::vector<python::Scalar>> sequences;
      try {
        // The distinct sequences meet the sort in the order of their cases'
        // first rows in the frame (an XES upload's file order; a CSV frame
        // is sorted by case), not the groupby's sorted case order (round BF,
        // observed black-box).
        auto groups = python::groupby(case_keys);
        std::stable_sort(groups.begin(), groups.end(),
                         [](const auto& a, const auto& b) { return a.rows.front() < b.rows.front(); });
        for (const auto& group : groups) {
          auto& sequence = sequences.emplace_back();
          for (const auto row : group.rows) sequence.push_back(resources[row]);
        }
      } catch (const python::TypeError&) {
        sequences.clear();  // the case column's own sort error is not modelled here
      }
      if (!skip_missing_resources) require_sortable_variants(sequences);
    }
    std::vector<python::Scalar> resource_values, activity_values;
    // The case-grouped pandas variants sort the resources of the rows their
    // groupby keeps: a row without a case is left out (round BD, observed
    // black-box).
    const bool grouped = case_id_variant(options.variant);
    // The pandas variants read the frame in its row order (an XES upload's
    // file order; round BG).
    for (const auto& row : pandas ? frame_rows(log) : trace_rows(log)) {
      const auto& trace = row.trace;
      const auto& event = row.event;
      if (grouped && !frame_row_scalar(log, trace, event, options.case_id_attribute)) continue;
      const auto resource = cell(trace, event, options.resource_attribute);
      if (joint) {
        // The joint-activities pandas variant drops each column's NaN on
        // its own before sorting it: a row without an activity still
        // sorts its resource, and the other way round (round BF, observed
        // black-box).
        const auto activity = cell(trace, event, options.activity_attribute);
        if (!(drop_missing && !activity))
          if (const auto value = sorted_cell(activity, options.activity_attribute)) activity_values.push_back(*value);
      }
      if ((drop_missing || skip_missing_resources) && !resource) continue;
      if (const auto value = sorted_cell(resource, options.resource_attribute)) resource_values.push_back(*value);
    }
    const auto object_column = [&](const std::string& key) {
      return frame_column_type(log, key) == DataFrameColumnType::kObject;
    };
    require_sortable(resource_values, object_column(options.resource_attribute));
    if (joint) require_sortable(activity_values, object_column(options.activity_attribute));
  }

  OrganizationalSnaResult result;
  result.variant = options.variant;
  result.directed = handover_variant(options.variant) ||
                    subcontracting_variant(options.variant);
  result.diagnostics.trace_count = input.trace_count();
  result.diagnostics.event_count = input.event_count();
  std::set<std::string> names;
  std::unordered_map<std::string, std::size_t> event_counts;
  // Equal values (1, 1.0, True) take the first one's name: in the frame's
  // row order for the pandas variants, the EventLog's for the others (round
  // BG).
  std::vector<std::optional<std::string>> alike_names;
  for (const auto& row : frame && pandas ? frame_rows(log) : trace_rows(log)) {
    const auto resource = select(row.trace, row.event, options.resource_attribute, true);
    if (resource) {
      names.insert(*resource);
      event_counts[*resource] += coded ? alike[alike_names.size()].count : 1;
    }
    if (coded) alike_names.push_back(resource);
  }
  const auto kept = kept_resources(names.size(), options, skip_missing_resources);
  result.resources.assign(names.begin(), names.end());
  result.diagnostics.resource_count = result.resources.size();
  std::unordered_map<std::string, std::size_t> ids;
  for (std::size_t i = 0; i < result.resources.size(); ++i)
    ids.emplace(result.resources[i], i);

  const auto regrouped = case_id_variant(options.variant) && !coded
                             ? regroup_traces(log, options.case_id_attribute, frame)
                             : std::nullopt;
  const auto& traces = regrouped ? *regrouped : log.traces;
  // The names a sequence holds: the resources (a regrouped case's events may
  // read another one).
  std::set<std::string> activity_names;
  if (regrouped)
    for (const auto& trace : traces)
      for (const auto& event : trace.events)
        if (const auto resource = select(trace, event, options.resource_attribute, true)) names.insert(*resource);
  if (joint)
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        if (const auto activity = select(trace, event, options.activity_attribute, false)) activity_names.insert(*activity);
  const std::vector<std::string> texts(names.begin(), names.end()), activities(activity_names.begin(), activity_names.end());
  const auto place = [](const std::vector<std::string>& sorted, const std::optional<std::string>& text) {
    if (!text) return std::uint32_t{0};
    return static_cast<std::uint32_t>(std::lower_bound(sorted.begin(), sorted.end(), *text) - sorted.begin()) + 1;
  };
  CaseSequences sequences;
  if (coded) {
    const auto& resources = coded->at(options.resource_attribute);
    const auto* const acts = joint ? &coded->at(options.activity_attribute) : nullptr;
    std::vector<std::uint32_t> resource_places(resources.values.size(), 0), activity_places(acts ? acts->values.size() : 0, 0);
    std::size_t i = 0;
    for (const auto& row : trace_rows(log)) {
      const auto at = alike[i].row;
      if (const auto code = resources.codes[at]; code != detail::CodedColumn::kMissing)
        resource_places[code] = place(texts, alike_names[i]);
      if (acts && acts->codes[at] != detail::CodedColumn::kMissing)
        activity_places[acts->codes[at]] = place(activities, select(row.trace, row.event, options.activity_attribute, false));
      ++i;
    }
    const auto placed = [](const std::vector<std::uint32_t>& codes, const std::vector<std::uint32_t>& places) {
      std::vector<std::uint32_t> result(codes.size(), 0);
      for (std::size_t row = 0; row < codes.size(); ++row)
        if (codes[row] != detail::CodedColumn::kMissing) result[row] = places[codes[row]];
      return result;
    };
    sequences.resources = placed(resources.codes, resource_places);
    if (acts) sequences.activities = placed(acts->codes, activity_places);
    sequences.starts = coded->case_rows;
    coded.reset();
  } else {
    for (const auto& trace : traces) {
      for (const auto& event : trace.events) {
        sequences.resources.push_back(place(texts, select(trace, event, options.resource_attribute, true)));
        if (joint) sequences.activities.push_back(place(activities, select(trace, event, options.activity_attribute, false)));
      }
      sequences.starts.push_back(sequences.resources.size());
    }
  }
  // A place's resource, none for a name that is no resource's.
  constexpr auto kNone = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> id_of(texts.size() + 1, kNone);
  for (std::size_t i = 0; i < texts.size(); ++i)
    if (const auto found = ids.find(texts[i]); found != ids.end()) id_of[i + 1] = found->second;

  using Sequence = std::span<const std::uint32_t>;
  PairWeights met(result.resources.size());
  double divisor = 1.0;
  switch (options.variant) {
    case OrganizationalSnaVariant::kHandover:
    case OrganizationalSnaVariant::kHandoverPandas: {
      // The different sequences in the order of their names.
      std::vector<Sequence> sorted;
      std::size_t longest = 0;
      for (std::size_t i = 0; i < sequences.cases(); ++i) {
        sorted.push_back(sequences.of_case(i));
        longest = std::max(longest, sorted.back().size());
      }
      std::sort(sorted.begin(), sorted.end(),
                [](Sequence a, Sequence b) { return std::lexicographical_compare(a.begin(), a.end(), b.begin(), b.end()); });
      std::vector<double> decay;
      if (options.beta != 0.0)
        for (std::size_t i = 0; i < longest; ++i) decay.push_back(std::pow(options.beta, static_cast<double>(i)));
      double dividend = 0.0;
      for (std::size_t first = 0, last = 0; first < sorted.size(); first = last) {
        const auto sequence = sorted[first];
        while (last < sorted.size() && std::ranges::equal(sorted[last], sequence)) ++last;
        const auto occurrence = last - first;
        for (std::size_t i = 0; i + 1 < sequence.size(); ++i) {
          for (std::size_t j = i + 1; j < sequence.size(); ++j) {
            const double weight = options.beta == 0.0 ? 1.0 : decay[j - i - 1];
            dividend += weight * occurrence;
            const auto source = id_of[sequence[i]], target = id_of[sequence[j]];
            if (source != kNone && target != kNone) met.at(source, target) += weight * occurrence;
            if (options.beta == 0.0) break;
          }
        }
      }
      if (dividend > 0.0) divisor = dividend;
      break;
    }
    case OrganizationalSnaVariant::kWorkingTogether:
    case OrganizationalSnaVariant::kWorkingTogetherPandas: {
      if (sequences.cases()) {
        // The log variant divides by len(EventLog) (cases); the pandas variant
        // divides by len(DataFrame), i.e. the number of event rows.
        const double denominator =
            options.variant == OrganizationalSnaVariant::kWorkingTogetherPandas
                ? static_cast<double>(input.event_count())
                : static_cast<double>(sequences.cases());
        const double normalizer = 1.0 / denominator;
        for (std::size_t c = 0; c < sequences.cases(); ++c) {
          std::vector<std::size_t> events;
          for (const auto own : sequences.of_case(c))
            if (id_of[own] != kNone) events.push_back(id_of[own]);
          std::sort(events.begin(), events.end());
          events.erase(std::unique(events.begin(), events.end()), events.end());
          for (std::size_t i = 0; i < events.size(); ++i) {
            for (std::size_t j = i + 1; j < events.size(); ++j) {
              met.at(events[i], events[j]) += normalizer;
              met.at(events[j], events[i]) += normalizer;
            }
          }
        }
      }
      break;
    }
    case OrganizationalSnaVariant::kSubcontracting:
    case OrganizationalSnaVariant::kSubcontractingPandas: {
      // The reference iterates resource variants (first appearance for the
      // log variant; descending (count, variant) for the pandas variant) and
      // only records the intermediaries of a source resource the first time
      // that source closes an n-window anywhere in the log: later windows of
      // an already-seen source add nothing. The divisor is the case count.
      struct Hash {
        std::size_t operator()(Sequence sequence) const {
          std::size_t hash = sequence.size();
          for (const auto own : sequence) hash = (hash ^ own) * 0x9E3779B97F4A7C15ull;
          return hash ^ (hash >> 32);
        }
      };
      struct Equal {
        bool operator()(Sequence a, Sequence b) const { return std::ranges::equal(a, b); }
      };
      std::vector<std::pair<Sequence, std::size_t>> variants;
      std::unordered_map<Sequence, std::size_t, Hash, Equal> positions;
      for (std::size_t c = 0; c < sequences.cases(); ++c) {
        const auto [it, inserted] = positions.emplace(sequences.of_case(c), variants.size());
        if (inserted) variants.push_back({it->first, 0});
        ++variants[it->second].second;
      }
      if (options.variant == OrganizationalSnaVariant::kSubcontractingPandas) {
        // A frame's resources compare as their typed values (numbers by value).
        // Round CX: a NaN cell (no value) sorts above every value. The
        // reference's order of equal-count variants holding NaN is not a
        // total order (pm4py compares NaN as unordered); of the orders tried
        // black-box this one agrees most often (1,342 of 1,500 random float
        // frames with NaN cells; NaN first, as before, 1,264). Declared.
        std::vector<std::uint32_t> typed(texts.size() + 1);  // a place's rank
        std::iota(typed.begin(), typed.end(), std::uint32_t{0});
        if (frame) {
          std::vector<std::uint32_t> order(typed.begin() + 1, typed.end());
          std::stable_sort(order.begin(), order.end(), [&](std::uint32_t a, std::uint32_t b) {
            return frame_names.less(texts[a - 1], texts[b - 1]);
          });
          for (std::uint32_t i = 0; i < order.size(); ++i) typed[order[i]] = i + 1;
        }
        const auto element_less = [&](std::uint32_t left, std::uint32_t right) {
          if (!left || !right) return left && !right;
          return typed[left] < typed[right];
        };
        std::sort(variants.begin(), variants.end(),
                  [&](const auto& left, const auto& right) {
                    if (left.second != right.second) return left.second > right.second;
                    return std::lexicographical_compare(right.first.begin(), right.first.end(),
                                                        left.first.begin(), left.first.end(),
                                                        element_less);
                  });
      }
      std::set<std::size_t> seen_sources;
      for (const auto& [events, occurrence] : variants) {
        for (std::size_t i = 0; i + options.n < events.size(); ++i) {
          if (!events[i] || events[i] != events[i + options.n]) continue;
          const auto source = id_of[events[i]];
          if (source == kNone) continue;
          if (!seen_sources.insert(source).second) continue;
          for (std::size_t j = i + 1; j < i + options.n; ++j)
            if (const auto intermediary = id_of[events[j]]; intermediary != kNone)
              met.at(source, intermediary) += static_cast<double>(occurrence);
        }
      }
      if (sequences.cases()) divisor = static_cast<double>(sequences.cases());
      break;
    }
    case OrganizationalSnaVariant::kJointActivities:
    case OrganizationalSnaVariant::kJointActivitiesPandas: {
      std::vector<std::vector<double>> vectors(result.resources.size(),
                                                std::vector<double>(activities.size()));
      for (std::size_t row = 0; row < sequences.resources.size(); ++row) {
        const auto own = id_of[sequences.resources[row]];
        if (own != kNone && sequences.activities[row]) vectors[own][sequences.activities[row] - 1] += 1.0;
      }
      // pearsonr rejects vectors shorter than two activities (scipy's
      // message; round BC, observed black-box).
      if (vectors.size() > 1 && activities.size() < 2)
        throw std::invalid_argument("ValueError: `x` and `y` must have length at least 2.");
      // Every two of 25,000 people are 312 million correlations; the network
      // of so many shows the most active ones alone (round OM).
      std::vector<std::size_t> compared(vectors.size());
      std::iota(compared.begin(), compared.end(), std::size_t{0});
      if (kept.most_active && vectors.size() > kHardResources)
        compared = most_active_resources(result.resources, event_counts, options.max_resources);
      for (std::size_t first = 0; first < compared.size(); ++first) {
        for (std::size_t second = first + 1; second < compared.size(); ++second) {
          const std::size_t a = compared[first], b = compared[second];
          const auto& x = vectors[a];
          const auto& y = vectors[b];

          const double mean_x = std::accumulate(x.begin(), x.end(), 0.0) / x.size();
          const double mean_y = std::accumulate(y.begin(), y.end(), 0.0) / y.size();
          double numerator = 0.0, xx = 0.0, yy = 0.0;
          for (std::size_t i = 0; i < x.size(); ++i) {
            const double dx = x[i] - mean_x, dy = y[i] - mean_y;
            numerator += dx * dy;
            xx += dx * dx;
            yy += dy * dy;
          }
          const double denominator = std::sqrt(xx * yy);
          // scipy.stats.pearsonr returns NaN for a constant input vector;
          // the NaN entry is kept, as the reference keeps it.
          const double correlation = denominator == 0.0
                                         ? std::numeric_limits<double>::quiet_NaN()
                                         : numerator / denominator;
          met.at(a, b) = correlation;
          met.at(b, a) = correlation;
        }
      }
      break;
    }
  }
  auto weights = std::move(met).all();
  if (divisor != 1.0)
    for (auto& [pair, weight] : weights) { (void)pair; weight /= divisor; }
  return finished_network(std::move(result), std::move(weights), event_counts, options, kept);
}
}  // namespace

}  // namespace minera
