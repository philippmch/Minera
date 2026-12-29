#include "minera/activity_alias.hpp"
#include "minera/json_export.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "frame_cells.hpp"
#include "python_scalar.hpp"
#include "minera/analysis_json_traces.hpp"
#include "minera/log_conversion.hpp"
#include "minera/pnml.hpp"
#include "minera/timestamp.hpp"
#include "root_cause_trace_key.hpp"
#include "sized_output.hpp"
#include "analysis_json_sections.hpp"
#include "case_columns.hpp"
#include "temporal_conformance_detail.hpp"

#include <new>
#include <algorithm>
#include <array>
#include <atomic>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <future>
#include <iomanip>
#include <map>
#include <limits>
#include <locale>
#include <mutex>
#include <numeric>
#include <optional>
#include <sstream>
#include <set>
#include <stdexcept>
#include <system_error>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <string_view>
#include <vector>

#include "json_record_list.hpp"
#include "counted_texts.hpp"
#include "key_places.hpp"
#include "parallel_parts.hpp"
#include "minera/version.hpp"
#include "minera/csv_untimed_rows.hpp"

namespace minera {
namespace {
// Set while an answer without its cases is written (OmitAnalysisTraces).
thread_local bool t_omit_analysis_traces = false;
// Set while an answer of the models alone is written (OmitAnalysisOverview).
thread_local bool t_omit_analysis_overview = false;
// Set while the long lists are written by reference (CompactAnalysisLists).
thread_local bool t_compact_analysis_lists = false;
// Set while the per-case conformance lists are too (CaseResultsByReference).
thread_local bool t_case_results_by_reference = false;
// Set while entries that many cases share are too (RepeatedResultsByReference).
thread_local bool t_repeated_results_by_reference = false;
// Above how many distinct entries only the ones that deviate most are listed
// (RepeatedResultsAtMost); 0 lists them all.
thread_local std::size_t t_repeated_results_most = 0;
// Whether the long lists of pairs and rules are written by columns too
// (JsonRecordList, round MP): the app asks for both at once.
bool lists_by_columns() { return t_compact_analysis_lists && t_case_results_by_reference; }
// While the models' conformance is written compactly: each top-level
// variant's activity ids and its position in the answer's "variants".
thread_local const std::map<std::vector<std::size_t>, std::size_t>* t_variant_positions = nullptr;

void write_attribute_detail(std::ostream& out, const EventAttribute& attribute);

// Shortest round-trip form of a finite double (std::to_chars), the shared
// writer for real numbers whose stream default of six significant digits
// would lose precision; non-finite values become null.
void write_round_trip_double(std::ostream& out, double value) {
  if (!std::isfinite(value)) { out << "null"; return; }
  char text[64];
  const auto converted = std::to_chars(text, text + sizeof(text), value);
  if (converted.ec != std::errc{})
    throw std::runtime_error("cannot format JSON number");
  out.write(text, converted.ptr - text);
}

void write_json_string(std::ostream& out, std::string_view value) {
  out << '"';
  for (const char c : value) {
    switch (c) {
      case '"': out << "\\\""; break;
      case '\\': out << "\\\\"; break;
      case '\b': out << "\\b"; break;
      case '\f': out << "\\f"; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      default:
        if (static_cast<unsigned char>(c) < 0x20) {
          constexpr char hex[] = "0123456789abcdef";
          out << "\\u00" << hex[(c >> 4) & 0xF] << hex[c & 0xF];
        } else {
          out << c;
        }
    }
  }
  out << '"';
}

// An activity name of a net or replay as printed (printed_activity_label).
void write_activity_label(std::ostream& out, std::string_view value) {
  write_json_string(out, printed_activity_label(value));
}

std::string_view operator_name(ProcessTreeOperator op) {
  switch (op) {
    case ProcessTreeOperator::kActivity: return "activity";
    case ProcessTreeOperator::kTau: return "tau";
    case ProcessTreeOperator::kSequence: return "sequence";
    case ProcessTreeOperator::kExclusive: return "exclusive";
    case ProcessTreeOperator::kInclusiveChoice: return "inclusive_or";
    case ProcessTreeOperator::kParallel: return "parallel";
    case ProcessTreeOperator::kInterleaving: return "interleaving";
    case ProcessTreeOperator::kLoop: return "loop";
  }
  return "tau";
}

void write_process_tree_node(std::ostream& out,
                             const ProcessTreeNode& node,
                             const ProcessTree& tree,
                             const DirectlyFollowsGraph& graph) {
  out << "{\"operator\": \"" << operator_name(node.op) << '"';
  if (node.op == ProcessTreeOperator::kActivity) {
    // Re-resolve the activity id against the graph so it matches the ids used
    // by the rest of the document regardless of interning order.
    const auto& name = tree.activities()[node.activity];
    const auto id = graph.activity_id(name);
    out << ", \"activity\": " << (id ? *id : node.activity);
  }
  if (!node.children.empty()) {
    out << ", \"children\": [";
    for (std::size_t i = 0; i < node.children.size(); ++i) {
      write_process_tree_node(out, node.children[i], tree, graph);
      out << (i + 1 < node.children.size() ? ", " : "");
    }
    out << ']';
  }
  out << '}';
}

// AnalysisConstraintCaseOrder's order for the constraint lists (null: log
// order). Per-case token-replay and alignment lists are put in their own
// log's case order where they are computed (case_list_order.hpp).
thread_local const std::vector<std::size_t>* t_constraint_case_order = nullptr;

thread_local const std::vector<std::size_t>* t_declare_case_order = nullptr;

// AnalysisBatchFrameReferences: the batches came from a CSV frame's typed
// cells, which the log's event texts need not spell, and may hold NaN
// instants (round IL).
thread_local bool t_batch_frame_references = false;

// The trace position of the k-th constraint-list entry.
std::size_t constraint_list_trace(std::size_t k, std::size_t count, bool declare = false) {
  const auto* order = declare && t_declare_case_order != nullptr ? t_declare_case_order : t_constraint_case_order;
  // An order of another count (a frame whose NaN case ids pm4py's
  // grouping drops or splits, round HT) leaves the log order.
  if (order == nullptr || order->size() != count) return k;
  return (*order)[k];
}


std::string_view process_tree_alignment_variant_name(ProcessTreeAlignmentVariant variant) {
  switch (variant) {
    case ProcessTreeAlignmentVariant::kSearchGraphPt: return "SEARCH_GRAPH_PT";
    case ProcessTreeAlignmentVariant::kDynamicProgramming: return "DYNAMIC_PROGRAMMING";
    case ProcessTreeAlignmentVariant::kMilp: return "MILP";
    case ProcessTreeAlignmentVariant::kApproximatedOriginal: return "APPROXIMATED_ORIGINAL";
  }
  return "SEARCH_GRAPH_PT";
}

std::string_view process_tree_alignment_move_type_name(ProcessTreeAlignmentMoveType type) {
  switch (type) {
    case ProcessTreeAlignmentMoveType::kSynchronous: return "sync";
    case ProcessTreeAlignmentMoveType::kLog: return "log";
    case ProcessTreeAlignmentMoveType::kModel: return "model";
  }
  return "sync";
}

// What `write(out, n)` writes for 0..count-1, each distinct text once and
// which of them n is, in the order they first come.
struct DistinctTexts {
  std::vector<std::string> texts;
  std::vector<std::size_t> of;
  bool too_many = false;  // more than the `most` asked for: nothing is listed
};

template <class Write>
DistinctTexts distinct_texts(std::size_t count, Write&& write, std::size_t most = 0) {
  // Round NB: the results are written in parts side by side (110,000 cases'
  // Declare results took 0.35 s on one thread, the last section of the
  // answer to be ready), each part listing its own distinct ones; the parts
  // are then joined in case order, so the list is the one pass' list.
  DistinctTexts all;
  all.of.resize(count);
  struct Part {
    std::size_t begin = 0, end = 0;
    std::vector<std::string> results;
  };
  std::vector<Part> parts;
  std::mutex parts_mutex;
  std::atomic<bool> too_many{false};
  detail::in_parallel_parts(count, 10'000, [&](std::size_t begin, std::size_t end) {
    Part part{begin, end, {}};
    std::unordered_map<std::string, std::size_t> positions;
    std::ostringstream text;
    for (std::size_t n = begin; n < end; ++n) {
      if (most != 0 && part.results.size() > most) too_many = true;
      if (too_many) return;
      text.str({});
      write(text, n);
      const auto [it, inserted] = positions.emplace(std::move(text).str(), part.results.size());
      if (inserted) part.results.push_back(it->first);
      all.of[n] = it->second;
    }
    const std::lock_guard<std::mutex> lock(parts_mutex);
    parts.push_back(std::move(part));
  });
  if (too_many) {
    all.too_many = true;
    return all;
  }
  std::sort(parts.begin(), parts.end(), [](const Part& left, const Part& right) { return left.begin < right.begin; });
  std::unordered_map<std::string_view, std::size_t> positions;
  std::vector<std::string*> results;
  for (auto& part : parts) {
    std::vector<std::size_t> joined(part.results.size());
    for (std::size_t k = 0; k < part.results.size(); ++k) {
      const auto [it, inserted] = positions.emplace(part.results[k], results.size());
      if (inserted) results.push_back(&part.results[k]);
      joined[k] = it->second;
    }
    for (std::size_t n = part.begin; n < part.end; ++n) all.of[n] = joined[all.of[n]];
  }
  if (most != 0 && results.size() > most) {
    all.too_many = true;
    return all;
  }
  all.texts.reserve(results.size());
  for (auto* text : results) all.texts.push_back(std::move(*text));
  return all;
}

void write_numbers(std::ostream& out, const std::vector<std::size_t>& numbers) {
  out << '[';
  for (std::size_t n = 0; n < numbers.size(); ++n) out << (n != 0 ? ", " : "") << numbers[n];
  out << ']';
}

// A list by reference: each distinct entry once and which one each case has.
// `shown` names the entries listed where they are not all of the `count`
// (RepeatedResultsAtMost), those that deviate most first.
struct ReferencedList {
  DistinctTexts found;
  std::size_t count = 0;
  std::optional<std::vector<std::size_t>> shown;
};

// `deviation(n)` says how far entry n is from what it is held against.
template <class Write, class Deviation>
ReferencedList referenced_list(std::size_t count, Write&& write, Deviation&& deviation) {
  ReferencedList list;
  list.count = count;
  const auto most = t_repeated_results_most;
  list.found = distinct_texts(count, write, most);
  if (!list.found.too_many) return list;
  std::vector<double> values(count);
  for (std::size_t n = 0; n < count; ++n) {
    values[n] = deviation(n);
    if (std::isnan(values[n])) values[n] = std::numeric_limits<double>::infinity();
  }
  auto& shown = list.shown.emplace(count);
  std::iota(shown.begin(), shown.end(), std::size_t{0});
  std::partial_sort(shown.begin(), shown.begin() + static_cast<std::ptrdiff_t>(most), shown.end(),
                    [&](std::size_t a, std::size_t b) { return values[a] != values[b] ? values[a] > values[b] : a < b; });
  shown.resize(most);
  list.found = distinct_texts(most, [&](std::ostream& out, std::size_t n) { write(out, shown[n]); });
  return list;
}

void write_referenced_list(std::ostream& out, const ReferencedList& list) {
  out << "{\"results\": [";
  for (std::size_t k = 0; k < list.found.texts.size(); ++k) out << (k != 0 ? ", " : "") << list.found.texts[k];
  out << "], \"of_case\": ";
  write_numbers(out, list.found.of);
  if (list.shown) {
    out << ", \"entries\": " << list.count << ", \"shown\": ";
    write_numbers(out, *list.shown);
  }
  out << '}';
}

// The list whose entry n `write(out, n)` writes: written out, or while
// RepeatedResultsByReference lives each distinct entry once.
template <class Write, class Deviation>
void write_repeated(std::ostream& out, std::size_t count, std::string_view comma, Write&& write,
                    Deviation&& deviation) {
  if (!t_repeated_results_by_reference) {
    out << '[';
    for (std::size_t n = 0; n < count; ++n) {
      if (n != 0) out << comma;
      write(out, n);
    }
    out << ']';
    return;
  }
  write_referenced_list(out, referenced_list(count, write, deviation));
}

void write_process_tree_alignment(std::ostream& out,
                                  const ProcessTreeAlignmentResult& result) {
  out << "{\"family\": \"PROCESS_TREE\", \"variant\": ";
  write_json_string(out, process_tree_alignment_variant_name(result.variant));
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"completed\": " << (result.completed ? "true" : "false")
      << ", \"timed_out\": " << (result.timed_out ? "true" : "false")
      << ", \"exhausted\": " << (result.exhausted ? "true" : "false")
      << ", \"total_cost\": " << result.total_cost
      << ", \"fitness\": ";
  write_round_trip_double(out, result.fitness);
  out << ", \"diagnostics\": {\"visited_states\": "
      << result.diagnostics.visited_states
      << ", \"queued_states\": " << result.diagnostics.queued_states
      << ", \"traversed_arcs\": " << result.diagnostics.traversed_arcs
      << ", \"lp_solved\": " << result.diagnostics.lp_solved
      << ", \"traces_aligned\": " << result.diagnostics.traces_aligned
      << ", \"message\": ";
  write_json_string(out, result.diagnostics.message);
  out << "}, \"traces\": ";
  write_repeated(out, result.traces.size(), ", ", [&](std::ostream& out, std::size_t i) {
    const auto& trace = result.traces[i];
    out << "{\"trace\": [";
    for (std::size_t j = 0; j < trace.trace.size(); ++j) {
      if (j != 0) out << ", ";
      write_json_string(out, trace.trace[j]);
    }
    out << "], \"cost\": " << trace.cost << ", \"fitness\": ";
    write_round_trip_double(out, trace.fitness);
    out << ", \"completed\": " << (trace.completed ? "true" : "false")
        << ", \"timed_out\": " << (trace.timed_out ? "true" : "false")
        << ", \"moves\": [";
    for (std::size_t j = 0; j < trace.moves.size(); ++j) {
      const auto& move = trace.moves[j];
      if (j != 0) out << ", ";
      out << "{\"type\": ";
      write_json_string(out, process_tree_alignment_move_type_name(move.type));
      out << ", \"log\": ";
      write_json_string(out, move.log_activity);
      out << ", \"model\": ";
      write_json_string(out, move.model_activity);
      out << ", \"activity\": ";
      write_json_string(out, move.activity);
      out << '}';
    }
    out << "]}";
  }, [&](std::size_t i) { return result.traces[i].cost; });
  out << '}';
}

void write_powl_node(std::ostream& out, const PowlNode& node,
                     const DirectlyFollowsGraph& graph) {
  switch (node.kind()) {
    case PowlNodeKind::kTransition: {
      const auto activity = graph.activity_id(node.label());
      if (!activity) {
        throw std::invalid_argument(
            "POWL transition activity is not registered: " + node.label());
      }
      out << "{\"kind\": \"transition\", \"activity\": " << *activity
          << ", \"frequency\": {\"minimum\": " << node.frequency().minimum
          << ", \"maximum\": ";
      if (node.frequency().maximum) out << *node.frequency().maximum;
      else out << "null";
      out << "}}";
      return;
    }
    case PowlNodeKind::kSilent:
      out << "{\"kind\": \"silent\"}";
      return;
    case PowlNodeKind::kXor:
      out << "{\"kind\": \"xor\"";
      break;
    case PowlNodeKind::kLoop:
      out << "{\"kind\": \"loop\"";
      break;
    case PowlNodeKind::kStrictPartialOrder:
      out << "{\"kind\": \"strict_partial_order\"";
      break;
  }
  out << ", \"children\": [";
  for (std::size_t i = 0; i < node.children().size(); ++i) {
    write_powl_node(out, node.children()[i], graph);
    out << (i + 1 < node.children().size() ? ", " : "");
  }
  out << ']';
  if (node.kind() == PowlNodeKind::kStrictPartialOrder) {
    out << ", \"order\": [";
    for (std::size_t i = 0; i < node.order().size(); ++i) {
      out << "{\"source\": " << node.order()[i].first
          << ", \"target\": " << node.order()[i].second << '}'
          << (i + 1 < node.order().size() ? ", " : "");
    }
    out << ']';
  }
  out << '}';
}

// A pair or activity holding the missing activity of a Polars frame
// (kLogSkeletonNullActivity, round FZ) has no graph id: the presentation
// leaves it out (the family result lists it).
bool log_skeleton_null_pair(const LogSkeletonPair& pair) {
  return pair.source == kLogSkeletonNullActivity || pair.target == kLogSkeletonNullActivity;
}

void write_log_skeleton_pairs(std::ostream& out,
                              const std::vector<LogSkeletonPair>& pairs,
                              const DirectlyFollowsGraph& graph) {
  detail::JsonRecordList list(out, lists_by_columns(), pairs.size(), {"source", "target"});
  for (std::size_t i = 0; i < pairs.size(); ++i) {
    if (log_skeleton_null_pair(pairs[i])) continue;
    const auto source = graph.activity_id(pairs[i].source);
    const auto target = graph.activity_id(pairs[i].target);
    if (!source || !target) {
      throw std::invalid_argument("log skeleton activity is not registered");
    }
    list.row(*source, *target);
  }
  list.finish();
}

void write_log_skeleton_model(std::ostream& out,
                              const LogSkeletonModel& model,
                              const DirectlyFollowsGraph& graph) {
  out << "{\"equivalence\": ";
  write_log_skeleton_pairs(out, model.equivalence, graph);
  out << ", \"always_after\": ";
  write_log_skeleton_pairs(out, model.always_after, graph);
  out << ", \"always_before\": ";
  write_log_skeleton_pairs(out, model.always_before, graph);
  out << ", \"never_together\": ";
  write_log_skeleton_pairs(out, model.never_together, graph);
  out << ", \"directly_follows\": ";
  write_log_skeleton_pairs(out, model.directly_follows, graph);
  out << ", \"activ_freq\": {";
  std::size_t emitted = 0;
  for (const auto& [activity, frequencies] : model.activ_freq) {
    if (activity == kLogSkeletonNullActivity) continue;
    const auto id = graph.activity_id(activity);
    if (!id) {
      throw std::invalid_argument("log skeleton activity is not registered: " +
                                  activity);
    }
    if (emitted++ != 0) out << ", ";
    write_json_string(out, std::to_string(*id));
    out << ": [";
    for (std::size_t i = 0; i < frequencies.size(); ++i) {
      out << frequencies[i] << (i + 1 < frequencies.size() ? ", " : "");
    }
    out << ']';
  }
  out << "}}";
}

// One case's log skeleton result without its case id: from "deviations"
// to "is_fit", as the list's entry writes it after "case_id".
void write_log_skeleton_result(std::ostream& out, const LogSkeletonConformance& result,
                               const DirectlyFollowsGraph& graph) {
  out << "\"deviations\": [";
  for (std::size_t j = 0; j < result.deviations.size(); ++j) {
    const auto& deviation = result.deviations[j];
    out << "{\"constraint\": ";
    write_json_string(out, deviation.constraint);
    if (deviation.constraint == "activ_freq") {
      const auto id = graph.activity_id(deviation.activity);
      if (!id) {
        throw std::invalid_argument(
            "log skeleton activity is not registered: " +
            deviation.activity);
      }
      out << ", \"activity\": " << *id
          << ", \"observed_frequency\": "
          << deviation.observed_frequency << ", \"allowed_frequencies\": [";
      for (std::size_t k = 0; k < deviation.allowed_frequencies.size(); ++k) {
        out << deviation.allowed_frequencies[k]
            << (k + 1 < deviation.allowed_frequencies.size() ? ", " : "");
      }
      out << ']';
    } else {
      const auto source = graph.activity_id(deviation.relation.source);
      const auto target = graph.activity_id(deviation.relation.target);
      if (!source || !target) {
        throw std::invalid_argument("log skeleton activity is not registered");
      }
      out << ", \"source\": " << *source << ", \"target\": "
          << *target;
    }
    out << '}' << (j + 1 < result.deviations.size() ? ", " : "");
  }
  out << "], \"no_dev_total\": " << result.no_dev_total
      << ", \"no_constr_total\": " << result.no_constr_total
      << ", \"dev_fitness\": ";
  write_round_trip_double(out, result.dev_fitness);
  out << ", \"is_fit\": " << (result.is_fit ? "true" : "false");
}

// A per-case conformance list written by reference (CaseResultsByReference,
// round LZ): most cases share their result (Road Traffic Fines' 150,370
// cases hold 27 distinct log skeleton and 72 Declare results, 40 MB of its
// 41 MB opening answer), so each distinct result is written once and each
// entry names its own by position:
//   {"order": [trace, ...], "results": [{...}, ...], "of_case": [k, ...]}
// where entry n is the case log.traces[order[n]] ("order" left out when it
// is n itself) with results[of_case[n]]; the case ids are the answer's
// "conformance_case_ids" (by trace). `result(out, trace)` writes a trace's
// result as the full list's entry writes it after its case id.
template <class WriteResult>
void write_case_results_by_reference(std::ostream& out, std::size_t count, bool declare,
                                     WriteResult&& result) {
  std::vector<std::size_t> traces(count);
  bool in_order = true;
  for (std::size_t n = 0; n < count; ++n) {
    traces[n] = constraint_list_trace(n, count, declare);
    in_order = in_order && traces[n] == n;
  }
  const auto found = distinct_texts(count, [&](std::ostream& text, std::size_t n) { result(text, traces[n]); });
  out << '{';
  if (!in_order) {
    out << "\"order\": ";
    write_numbers(out, traces);
    out << ", ";
  }
  out << "\"results\": [";
  for (std::size_t k = 0; k < found.texts.size(); ++k) out << (k != 0 ? ", {" : "{") << found.texts[k] << '}';
  out << "], \"of_case\": ";
  write_numbers(out, found.of);
  out << '}';
}

void write_log_skeleton_conformance(
    std::ostream& out, const EventLog& log,
    const std::vector<LogSkeletonConformance>& conformance,
    const DirectlyFollowsGraph& graph, bool by_reference = false) {
  if (by_reference) {
    write_case_results_by_reference(out, conformance.size(), false, [&](std::ostream& text, std::size_t i) {
      write_log_skeleton_result(text, conformance[i], graph);
    });
    return;
  }
  out << '[';
  for (std::size_t n = 0; n < conformance.size(); ++n) {
    const auto i = constraint_list_trace(n, conformance.size());
    out << "{\"case_id\": ";
    write_json_string(out, log.traces[i].case_id);
    out << ", ";
    write_log_skeleton_result(out, conformance[i], graph);
    out << '}' << (n + 1 < conformance.size() ? ", " : "");
  }
  out << ']';
}

bool is_log_skeleton_pair_constraint(std::string_view constraint) {
  return constraint == "equivalence" || constraint == "always_after" ||
         constraint == "always_before" || constraint == "never_together" ||
         constraint == "directly_follows";
}

void validate_log_skeleton_pair(const LogSkeletonPair& pair,
                                const DirectlyFollowsGraph& graph) {
  if (log_skeleton_null_pair(pair)) return;
  if (!graph.activity_id(pair.source) || !graph.activity_id(pair.target)) {
    throw std::invalid_argument("log skeleton pair activity is not registered");
  }
}

void validate_log_skeleton_model(const LogSkeletonModel& model,
                                 const DirectlyFollowsGraph& graph) {
  const auto validate_pairs = [&](const std::vector<LogSkeletonPair>& pairs) {
    for (const auto& pair : pairs) validate_log_skeleton_pair(pair, graph);
  };
  validate_pairs(model.equivalence);
  validate_pairs(model.always_after);
  validate_pairs(model.always_before);
  validate_pairs(model.never_together);
  validate_pairs(model.directly_follows);
  for (const auto& [activity, frequencies] : model.activ_freq) {
    if (activity != kLogSkeletonNullActivity && !graph.activity_id(activity)) {
      throw std::invalid_argument(
          "log skeleton activity is not registered: " + activity);
    }
    (void)frequencies;
  }
}

void validate_log_skeleton_conformance(
    const EventLog& log, const std::vector<LogSkeletonConformance>& conformance,
    const DirectlyFollowsGraph& graph) {
  if (conformance.size() != log.traces.size()) {
    throw std::invalid_argument(
        "log skeleton conformance must contain one result per trace");
  }
  detail::in_parallel_parts(conformance.size(), 8192, [&](std::size_t begin, std::size_t end) {
    for (std::size_t at = begin; at < end; ++at) {
      const auto& result = conformance[at];
      for (const auto& deviation : result.deviations) {
        if (deviation.constraint == "activ_freq") {
          if (!graph.activity_id(deviation.activity)) {
            throw std::invalid_argument(
                "log skeleton activity is not registered: " +
                deviation.activity);
          }
        } else if (is_log_skeleton_pair_constraint(deviation.constraint)) {
          validate_log_skeleton_pair(deviation.relation, graph);
        } else {
          throw std::invalid_argument(
              "unknown log skeleton deviation constraint: " +
              deviation.constraint);
        }
      }
    }
  });
}

constexpr std::string_view kDeclareFamilies[] = {
    kDeclareExistence, kDeclareExactlyOne, kDeclareInit,
    kDeclareRespondedExistence, kDeclareResponse, kDeclarePrecedence,
    kDeclareSuccession, kDeclareAltResponse, kDeclareAltPrecedence,
    kDeclareAltSuccession, kDeclareChainResponse, kDeclareChainPrecedence,
    kDeclareChainSuccession, kDeclareAbsence, kDeclareCoexistence,
    kDeclareNonCoexistence, kDeclareNonSuccession,
    kDeclareNonChainSuccession};

bool declare_family_is_unary(std::string_view family) {
  return family == kDeclareExistence || family == kDeclareExactlyOne ||
         family == kDeclareInit || family == kDeclareAbsence;
}

bool declare_family_known(std::string_view family) {
  return std::find(std::begin(kDeclareFamilies), std::end(kDeclareFamilies),
                   family) != std::end(kDeclareFamilies);
}

void validate_declare_model(const DeclareModel& model,
                            const DirectlyFollowsGraph& graph) {
  for (const auto& [family, rules] : model.rules) {
    if (!declare_family_known(family)) {
      throw std::invalid_argument("unknown Declare template family: " + family);
    }
    const bool unary = declare_family_is_unary(family);
    for (const auto& rule : rules) {
      if (!graph.activity_id(rule.first)) {
        throw std::invalid_argument("Declare rule activity is not registered");
      }
      if (unary) {
        if (rule.binary) {
          throw std::invalid_argument("Declare unary rule has binary fields");
        }
      } else {
        // A binary rule whose second activity is falsy is keyed by its first
        // alone in pm4py's model (round HF: an XES log shape's empty str).
        if (rule.binary && !graph.activity_id(rule.second)) {
          throw std::invalid_argument(
              "Declare binary rule has invalid activity fields");
        }
      }
    }
  }
}

void validate_declare_conformance(
    const EventLog& log, const std::vector<DeclareConformance>& conformance,
    const DirectlyFollowsGraph& graph) {
  if (conformance.size() != log.traces.size()) {
    throw std::invalid_argument(
        "Declare conformance must contain one result per trace");
  }
  // Round MW: a part of the cases per thread (0.25 s of an open of 80,000).
  detail::in_parallel_parts(conformance.size(), 8192, [&](std::size_t begin, std::size_t end) {
    for (std::size_t at = begin; at < end; ++at) {
      const auto& result = conformance[at];
      if (!std::isfinite(result.dev_fitness)) {
        throw std::invalid_argument("Declare conformance fitness must be finite");
      }
      for (const auto& deviation : result.deviations) {
        if (!declare_family_known(deviation.template_name)) {
          throw std::invalid_argument("unknown Declare deviation template: " +
                                      deviation.template_name);
        }
        const bool unary = declare_family_is_unary(deviation.template_name);
        if (!graph.activity_id(deviation.first)) {
          throw std::invalid_argument(
              "Declare deviation activity is not registered");
        }
        if (unary) {
          if (deviation.binary) {
            throw std::invalid_argument(
                "Declare unary deviation has binary fields");
          }
        } else if (!deviation.binary || !graph.activity_id(deviation.second)) {
          throw std::invalid_argument(
              "Declare binary deviation has invalid activity fields");
        }
      }
    }
  });
}

void write_declare_model(std::ostream& out, const DeclareModel& model,
                         const DirectlyFollowsGraph& graph) {
  out << '{';
  for (std::size_t i = 0; i < std::size(kDeclareFamilies); ++i) {
    if (i != 0) out << ", ";
    const auto family = kDeclareFamilies[i];
    write_json_string(out, family);
    out << ": ";
    const auto found = model.rules.find(std::string(family));
    std::vector<const DeclareConstraint*> ordered;
    if (found != model.rules.end()) {
      ordered.reserve(found->second.size());
      for (const auto& rule : found->second) ordered.push_back(&rule);
      std::stable_sort(ordered.begin(), ordered.end(),
                       [](const auto* lhs, const auto* rhs) {
                         return std::tie(lhs->first, lhs->second, lhs->binary,
                                         lhs->support, lhs->confidence) <
                                std::tie(rhs->first, rhs->second, rhs->binary,
                                         rhs->support, rhs->confidence);
                       });
    }
    const auto exactly = [](double value) {
      return [value](std::ostream& text) { write_round_trip_double(text, value); };
    };
    const auto pairs = static_cast<std::size_t>(
        std::count_if(ordered.begin(), ordered.end(), [](const auto* rule) { return rule->binary; }));
    if (pairs == ordered.size()) {
      detail::JsonRecordList list(out, lists_by_columns(), ordered.size(),
                                  {"source", "target", "support", "confidence"});
      for (const auto* rule : ordered)
        list.row(*graph.activity_id(rule->first), *graph.activity_id(rule->second),
                 exactly(rule->support), exactly(rule->confidence));
      list.finish();
    } else if (pairs == 0) {
      detail::JsonRecordList list(out, lists_by_columns(), ordered.size(),
                                  {"activity", "support", "confidence"});
      for (const auto* rule : ordered)
        list.row(*graph.activity_id(rule->first), exactly(rule->support), exactly(rule->confidence));
      list.finish();
    } else {
      // A family of pairs also holds rules keyed by their first step alone
      // where the second is falsy (round HF): row by row, each with its keys.
      out << '[';
      for (const auto* rule : ordered) {
        if (rule != ordered.front()) out << ", ";
        if (rule->binary)
          out << "{\"source\": " << *graph.activity_id(rule->first)
              << ", \"target\": " << *graph.activity_id(rule->second);
        else
          out << "{\"activity\": " << *graph.activity_id(rule->first);
        out << ", \"support\": ";
        write_round_trip_double(out, rule->support);
        out << ", \"confidence\": ";
        write_round_trip_double(out, rule->confidence);
        out << '}';
      }
      out << ']';
    }
  }
  out << '}';
}

// A Declare deviation's rule: template, binary, first and second activity,
// read in place from the deviations, which outlive the lists written from
// them (round ME: copying the three names of each of BPIC 2017's
// deviations twice took a fifth of a second of its answer).
using DeclareRuleKey = std::tuple<std::string_view, bool, std::string_view, std::string_view>;

DeclareRuleKey declare_rule_key(const DeclareDeviation& deviation) {
  return {deviation.template_name, deviation.binary, deviation.first,
          deviation.binary ? std::string_view(deviation.second) : std::string_view()};
}

void write_declare_rule(std::ostream& out, const DeclareDeviation& deviation,
                        const DirectlyFollowsGraph& graph) {
  out << "{\"template\": ";
  write_json_string(out, deviation.template_name);
  if (deviation.binary) {
    out << ", \"source\": " << *graph.activity_id(deviation.first)
        << ", \"target\": " << *graph.activity_id(deviation.second);
  } else {
    out << ", \"activity\": " << *graph.activity_id(deviation.first);
  }
  out << '}';
}

// The distinct rules the cases break, in the order the list meets them, as
// the "declare_deviation_rules" list (CompactAnalysisLists); `positions`
// receives each rule's place in it. By columns (round MP), a rule about one
// step has no source and target, one about two no activity (null).
void write_declare_deviation_rules(std::ostream& out,
                                   const std::vector<DeclareConformance>& conformance,
                                   const DirectlyFollowsGraph& graph,
                                   std::map<DeclareRuleKey, std::size_t>& positions) {
  std::vector<const DeclareDeviation*> rules;
  for (std::size_t n = 0; n < conformance.size(); ++n) {
    const auto i = constraint_list_trace(n, conformance.size(), true);
    for (const auto& deviation : conformance[i].deviations)
      if (positions.emplace(declare_rule_key(deviation), rules.size()).second) rules.push_back(&deviation);
  }
  if (lists_by_columns() && rules.size() >= detail::JsonRecordList::kColumnsFrom) {
    detail::JsonRecordList list(out, true, rules.size(), {"template", "source", "target", "activity"});
    const auto id = [&](const std::string& activity, bool present) {
      return [&activity, &graph, present](std::ostream& text) {
        if (present) text << *graph.activity_id(activity);
        else text << "null";
      };
    };
    for (const auto* rule : rules)
      list.row([&](std::ostream& text) { write_json_string(text, rule->template_name); },
               id(rule->first, rule->binary), id(rule->second, rule->binary), id(rule->first, !rule->binary));
    list.finish();
    return;
  }
  out << '[';
  for (std::size_t k = 0; k < rules.size(); ++k) {
    if (k != 0) out << ", ";
    write_declare_rule(out, *rules[k], graph);
  }
  out << ']';
}

// One case's Declare result without its trace index and case id: from
// "deviations" to "is_fit", as the list's entry writes it after "case_id".
void write_declare_result(std::ostream& out, const DeclareConformance& result,
                          const DirectlyFollowsGraph& graph,
                          const std::map<DeclareRuleKey, std::size_t>* rule_positions) {
  out << "\"deviations\": [";
  for (std::size_t j = 0; j < result.deviations.size(); ++j) {
    const auto& deviation = result.deviations[j];
    if (j != 0) out << ", ";
    if (rule_positions != nullptr) {
      out << rule_positions->at(declare_rule_key(deviation));
      continue;
    }
    out << "{\"template\": ";
    write_json_string(out, deviation.template_name);
    if (deviation.binary) {
      out << ", \"source\": " << *graph.activity_id(deviation.first)
          << ", \"target\": " << *graph.activity_id(deviation.second);
    } else {
      out << ", \"activity\": " << *graph.activity_id(deviation.first);
    }
    out << '}';
  }
  out << "], \"no_constr_total\": " << result.no_constr_total
      << ", \"no_dev_total\": " << result.no_dev_total
      << ", \"dev_fitness\": ";
  write_round_trip_double(out, result.dev_fitness);
  out << ", \"is_fit\": " << (result.is_fit ? "true" : "false");
}

void write_declare_conformance(
    std::ostream& out, const EventLog& log,
    const std::vector<DeclareConformance>& conformance,
    const DirectlyFollowsGraph& graph,
    const std::map<DeclareRuleKey, std::size_t>* rule_positions = nullptr,
    bool by_reference = false) {
  if (by_reference) {
    write_case_results_by_reference(out, conformance.size(), true, [&](std::ostream& text, std::size_t i) {
      write_declare_result(text, conformance[i], graph, rule_positions);
    });
    return;
  }
  out << '[';
  for (std::size_t n = 0; n < conformance.size(); ++n) {
    const auto i = constraint_list_trace(n, conformance.size(), true);
    if (n != 0) out << ", ";
    out << "{\"trace_index\": " << i << ", \"case_id\": ";
    write_json_string(out, log.traces[i].case_id);
    out << ", ";
    write_declare_result(out, conformance[i], graph, rule_positions);
    out << '}';
  }
  out << ']';
}

std::size_t footprint_activity_id(const DirectlyFollowsGraph& graph,
                                  const std::string& activity) {
  const auto id = graph.activity_id(activity);
  if (!id) {
    throw std::invalid_argument("footprint activity is not registered: " +
                                activity);
  }
  return *id;
}

void validate_footprint_pair(const FootprintPair& pair,
                             const DirectlyFollowsGraph& graph) {
  (void)footprint_activity_id(graph, pair.first);
  (void)footprint_activity_id(graph, pair.second);
}

void validate_footprint(const Footprint& footprint,
                        const DirectlyFollowsGraph& graph) {
  for (const auto& [pair, count] : footprint.dfg) {
    validate_footprint_pair(pair, graph);
    (void)count;
  }
  for (const auto& pair : footprint.sequence) {
    validate_footprint_pair(pair, graph);
  }
  for (const auto& pair : footprint.parallel) {
    validate_footprint_pair(pair, graph);
  }
  const auto validate_activities = [&](const auto& activities) {
    for (const auto& activity : activities) {
      (void)footprint_activity_id(graph, activity);
    }
  };
  validate_activities(footprint.start_activities);
  validate_activities(footprint.end_activities);
  validate_activities(footprint.activities);
  if (footprint.activities_always_happening) {
    validate_activities(*footprint.activities_always_happening);
  }
  if (footprint.trace) validate_activities(*footprint.trace);
}

void validate_footprints_extensive(
    const FootprintsExtensiveResult& result,
    const DirectlyFollowsGraph& graph) {
  for (const auto& pair : result.footprints) {
    validate_footprint_pair(pair, graph);
  }
  for (const auto& activity : result.start_activities) {
    (void)footprint_activity_id(graph, activity);
  }
  for (const auto& activity : result.end_activities) {
    (void)footprint_activity_id(graph, activity);
  }
  for (const auto& activity : result.activities_always_happening) {
    (void)footprint_activity_id(graph, activity);
  }
}

void validate_footprints_analysis(const FootprintsAnalysis& analysis,
                                  const EventLog& log,
                                  const DirectlyFollowsGraph& graph) {
  // The analysis' own traces: an XES frame session's footprints group the
  // frame's rows by case id as pm4py's EventLog conversion does (round GP),
  // so their case ids, when given, count the traces.
  const std::size_t trace_count =
      analysis.trace_case_ids.empty() ? log.traces.size() : analysis.trace_case_ids.size();
  if (analysis.activity_attribute.empty() ||
      analysis.case_id_attribute.empty()) {
    throw std::invalid_argument(
        "footprints diagnostic selectors must not be empty");
  }
  if (analysis.entire_event_log) {
    validate_footprint(*analysis.entire_event_log, graph);
  }
  if (analysis.entire_dataframe) {
    validate_footprint(*analysis.entire_dataframe, graph);
  }
  if (analysis.polars_lazyframes) {
    validate_footprint(*analysis.polars_lazyframes, graph);
  }
  if (analysis.trace_by_trace) {
    if (analysis.trace_by_trace->size() != trace_count) {
      throw std::invalid_argument(
          "trace-by-trace footprints must contain one result per trace");
    }
    for (const auto& footprint : *analysis.trace_by_trace) {
      validate_footprint(footprint, graph);
    }
  }
  if (analysis.dfg) validate_footprint(*analysis.dfg, graph);
  if (analysis.process_tree) validate_footprint(*analysis.process_tree, graph);
  if (analysis.powl) validate_footprint(*analysis.powl, graph);
  if (analysis.petri_reach_graph) {
    validate_footprint(*analysis.petri_reach_graph, graph);
  }
  validate_footprint(analysis.model_footprint, graph);
  static const std::set<std::string> models = {
      "process_tree", "powl", "inductive", "alpha", "heuristic", "dfg"};
  if (!models.contains(analysis.model)) {
    throw std::invalid_argument("unknown footprints model: " + analysis.model);
  }
  if (analysis.log_model) {
    for (const auto& pair : *analysis.log_model) {
      validate_footprint_pair(pair, graph);
    }
  }
  if (analysis.log_extensive) {
    validate_footprints_extensive(*analysis.log_extensive, graph);
  }
  if (analysis.trace_extensive) {
    if (analysis.trace_extensive->size() != trace_count) {
      throw std::invalid_argument(
          "trace-extensive footprints must contain one result per trace");
    }
    for (const auto& result : *analysis.trace_extensive) {
      validate_footprints_extensive(result, graph);
    }
  }
  if (!std::isfinite(analysis.precision) ||
      !std::isfinite(analysis.log_fitness) ||
      !std::isfinite(analysis.perc_fit_traces)) {
    throw std::invalid_argument("footprints metrics must be finite");
  }
}

std::vector<std::size_t> resolve_footprint_activities(
    const std::set<std::string>& activities,
    const DirectlyFollowsGraph& graph) {
  std::vector<std::size_t> resolved;
  resolved.reserve(activities.size());
  for (const auto& activity : activities) {
    resolved.push_back(footprint_activity_id(graph, activity));
  }
  std::sort(resolved.begin(), resolved.end());
  return resolved;
}

void write_footprint_ids(std::ostream& out,
                         const std::set<std::string>& activities,
                         const DirectlyFollowsGraph& graph) {
  const auto resolved = resolve_footprint_activities(activities, graph);
  out << '[';
  for (std::size_t i = 0; i < resolved.size(); ++i) {
    out << resolved[i] << (i + 1 < resolved.size() ? ", " : "");
  }
  out << ']';
}

void write_footprint_pairs(std::ostream& out,
                           const std::set<FootprintPair>& pairs,
                           const DirectlyFollowsGraph& graph) {
  std::vector<std::pair<std::size_t, std::size_t>> resolved;
  resolved.reserve(pairs.size());
  for (const auto& pair : pairs) {
    resolved.emplace_back(footprint_activity_id(graph, pair.first),
                          footprint_activity_id(graph, pair.second));
  }
  std::sort(resolved.begin(), resolved.end());
  detail::JsonRecordList list(out, lists_by_columns(), resolved.size(), {"source", "target"});
  for (const auto& [source, target] : resolved) list.row(source, target);
  list.finish();
}

void write_footprint(std::ostream& out, const Footprint& footprint,
                     const DirectlyFollowsGraph& graph) {
  out << '{';
  bool emitted = false;
  const auto field = [&](std::string_view name) {
    if (emitted) out << ", ";
    emitted = true;
    write_json_string(out, name);
    out << ": ";
  };
  if (footprint.dfg_present) {
    field("dfg");
    struct ResolvedDfg {
      std::size_t source;
      std::size_t target;
      std::uint64_t count;
    };
    std::vector<ResolvedDfg> resolved;
    resolved.reserve(footprint.dfg.size());
    for (const auto& [pair, count] : footprint.dfg) {
      resolved.push_back({footprint_activity_id(graph, pair.first),
                          footprint_activity_id(graph, pair.second), count});
    }
    std::sort(resolved.begin(), resolved.end(),
              [](const auto& lhs, const auto& rhs) {
                return std::tie(lhs.source, lhs.target, lhs.count) <
                       std::tie(rhs.source, rhs.target, rhs.count);
              });
    detail::JsonRecordList list(out, lists_by_columns(), resolved.size(), {"source", "target", "count"});
    for (const auto& edge : resolved) list.row(edge.source, edge.target, edge.count);
    list.finish();
  }
  field("sequence");
  write_footprint_pairs(out, footprint.sequence, graph);
  field("parallel");
  write_footprint_pairs(out, footprint.parallel, graph);
  field("atomic_interleaving");
  write_footprint_pairs(out, footprint.atomic_interleaving, graph);
  if (footprint.start_activities_present) {
    field("start_activities");
    write_footprint_ids(out, footprint.start_activities, graph);
  }
  if (footprint.end_activities_present) {
    field("end_activities");
    write_footprint_ids(out, footprint.end_activities, graph);
  }
  field("activities");
  write_footprint_ids(out, footprint.activities, graph);
  // A null activity (Polars adapter) has no graph id, so it is reported as a
  // flag only when present.
  if (footprint.activities_include_null) {
    field("activities_include_null");
    out << "true";
  }
  if (footprint.start_activities_include_null) {
    field("start_activities_include_null");
    out << "true";
  }
  if (footprint.end_activities_include_null) {
    field("end_activities_include_null");
    out << "true";
  }
  if (footprint.skippable) {
    field("skippable");
    out << (*footprint.skippable ? "true" : "false");
  }
  if (footprint.activities_always_happening) {
    field("activities_always_happening");
    write_footprint_ids(out, *footprint.activities_always_happening, graph);
  }
  if (footprint.min_trace_length_present) {
    field("min_trace_length");
    if (footprint.min_trace_length) {
      out << *footprint.min_trace_length;
    } else {
      out << "null";
    }
  }
  if (footprint.max_trace_length_without_loops) {
    field("max_trace_length_without_loops");
    out << *footprint.max_trace_length_without_loops;
  }
  if (footprint.trace) {
    field("trace");
    out << '[';
    for (std::size_t i = 0; i < footprint.trace->size(); ++i) {
      out << footprint_activity_id(graph, (*footprint.trace)[i])
          << (i + 1 < footprint.trace->size() ? ", " : "");
    }
    out << ']';
  }
  out << '}';
}

void write_footprints_extensive_fields(
    std::ostream& out, const FootprintsExtensiveResult& result,
    const DirectlyFollowsGraph& graph) {
  out << "\"footprints\": ";
  write_footprint_pairs(out, result.footprints, graph);
  out << ", \"start_activities\": ";
  write_footprint_ids(out, result.start_activities, graph);
  out << ", \"end_activities\": ";
  write_footprint_ids(out, result.end_activities, graph);
  out << ", \"activities_always_happening\": ";
  write_footprint_ids(out, result.activities_always_happening, graph);
  out << ", \"min_length_fit\": "
      << (result.min_length_fit ? "true" : "false")
      << ", \"is_footprints_fit\": "
      << (result.is_footprints_fit ? "true" : "false")
      << ", \"is_fit\": " << (result.is_fit ? "true" : "false");
}

void write_footprints_extensive(std::ostream& out,
                                const FootprintsExtensiveResult& result,
                                const DirectlyFollowsGraph& graph) {
  out << '{';
  write_footprints_extensive_fields(out, result, graph);
  out << '}';
}

void write_footprints_analysis(std::ostream& out,
                               const FootprintsAnalysis& analysis,
                               const EventLog& log,
                               const DirectlyFollowsGraph& graph) {
  const auto diagnostic_case_id = [&](std::size_t index) -> const std::string& {
    if (index < analysis.trace_case_ids.size())
      return analysis.trace_case_ids[index];
    return log.traces[index].case_id;
  };
  out << "{\"discovery\": {";
  bool emitted = false;
  const auto discovery = [&](std::string_view name,
                             const Footprint& footprint) {
    if (emitted) out << ", ";
    emitted = true;
    write_json_string(out, name);
    out << ": ";
    write_footprint(out, footprint, graph);
  };
  if (analysis.entire_event_log) {
    discovery("entire_event_log", *analysis.entire_event_log);
  }
  if (analysis.entire_dataframe) {
    discovery("entire_dataframe", *analysis.entire_dataframe);
  }
  if (analysis.polars_lazyframes) {
    discovery("polars_lazyframes", *analysis.polars_lazyframes);
  }
  if (analysis.trace_by_trace) {
    if (emitted) out << ", ";
    emitted = true;
    out << "\"trace_by_trace\": [";
    for (std::size_t i = 0; i < analysis.trace_by_trace->size(); ++i) {
      out << "{\"trace_index\": " << i << ", \"case_id\": ";
      write_json_string(out, diagnostic_case_id(i));
      out << ", \"footprint\": ";
      write_footprint(out, (*analysis.trace_by_trace)[i], graph);
      out << '}' << (i + 1 < analysis.trace_by_trace->size() ? ", " : "");
    }
    out << ']';
  }
  if (analysis.dfg) discovery("dfg", *analysis.dfg);
  if (analysis.process_tree) discovery("process_tree", *analysis.process_tree);
  if (analysis.powl) discovery("powl", *analysis.powl);
  if (analysis.petri_reach_graph) {
    discovery("petri_reach_graph", *analysis.petri_reach_graph);
  }
  out << "}, \"conformance\": {\"model\": ";
  write_json_string(out, analysis.model);
  if (analysis.log_model) {
    out << ", \"log_model\": {\"strict\": "
        << (analysis.strict ? "true" : "false")
        << ", \"violations\": ";
    write_footprint_pairs(out, *analysis.log_model, graph);
    out << ", \"is_fit\": "
        << (analysis.log_model->empty() ? "true" : "false") << '}';
  }
  if (analysis.log_extensive) {
    out << ", \"log_extensive\": ";
    write_footprints_extensive(out, *analysis.log_extensive, graph);
  }
  if (analysis.trace_extensive) {
    out << ", \"trace_extensive\": [";
    for (std::size_t i = 0; i < analysis.trace_extensive->size(); ++i) {
      out << "{\"trace_index\": " << i << ", \"case_id\": ";
      write_json_string(out, diagnostic_case_id(i));
      out << ", ";
      write_footprints_extensive_fields(
          out, (*analysis.trace_extensive)[i], graph);
      out << '}' << (i + 1 < analysis.trace_extensive->size() ? ", " : "");
    }
    out << ']';
  }
  out << "}, \"metrics\": {\"precision\": ";
  write_round_trip_double(out, analysis.precision);
  out << ", \"log_fitness\": ";
  write_round_trip_double(out, analysis.log_fitness);
  out << ", \"perc_fit_traces\": ";
  write_round_trip_double(out, analysis.perc_fit_traces);
  out << '}';
  if (analysis.activity_attribute != "concept:name") {
    out << ", \"activity_attribute\": ";
    write_json_string(out, analysis.activity_attribute);
  }
  if (analysis.case_id_attribute != "case:concept:name") {
    out << ", \"case_id_attribute\": ";
    write_json_string(out, analysis.case_id_attribute);
  }
  out << '}';
}

void write_place_list(std::ostream& out, const std::vector<std::size_t>& places) {
  out << '[';
  for (std::size_t i = 0; i < places.size(); ++i) {
    out << places[i] << (i + 1 < places.size() ? ", " : "");
  }
  out << ']';
}

void write_petri_net(std::ostream& out,
                     const PetriNet& net,
                     const DirectlyFollowsGraph& graph) {
  out << "{\"place_count\": " << net.place_count()
      << ", \"source\": " << net.source() << ", \"sink\": " << net.sink()
      << ", \"transitions\": [";
  const auto& transitions = net.transitions();
  for (std::size_t i = 0; i < transitions.size(); ++i) {
    const auto& transition = transitions[i];
    out << "{\"activity\": ";
    if (transition.silent()) {
      out << "null";
    } else {
      // Re-resolve through the activity name so the id matches the rest of the
      // document regardless of the net's own interning order.
      const auto& name = net.activities()[*transition.activity];
      const auto id = graph.activity_id(name);
      out << (id ? *id : *transition.activity);
    }
    out << ", \"inputs\": ";
    write_place_list(out, transition.inputs);
    out << ", \"outputs\": ";
    write_place_list(out, transition.outputs);
    out << ", \"reset_inputs\": ";
    write_place_list(out, transition.reset_inputs);
    out << ", \"inhibitor_inputs\": ";
    write_place_list(out, transition.inhibitor_inputs);
    const auto weights = [&](const char* name,const std::vector<PetriArcWeight>& values) {
      if (values.empty()) return;
      out << ", \"" << name << "\": [";
      for (std::size_t j = 0; j < values.size(); ++j) {
        if (j) out << ',';
        out << (values[j].negative && values[j].magnitude ? "-" : "") << values[j].magnitude;
      }
      out << ']';
    };
    weights("input_weights",transition.input_weights);
    weights("output_weights",transition.output_weights);
    out << '}' << (i + 1 < transitions.size() ? ", " : "");
  }
  out << "]}";
}

void write_heuristic_performance_summary(
    std::ostream& out, const HeuristicPerformanceSummary& summary) {
  // Match PM4Py's public all-aggregation object keys.  The native scalar
  // representation remains available separately for compatibility callers.
  out << "{\"median\": " << summary.median
      << ", \"min\": " << summary.minimum
      << ", \"max\": " << summary.maximum
      << ", \"stdev\": " << summary.stdev
      << ", \"sum\": " << summary.sum
      << ", \"mean\": " << summary.mean << '}';
}

[[noreturn]] void throw_non_finite_heuristic_performance_value() {
  throw std::invalid_argument(
      "heuristic performance values must contain only finite numbers");
}

void validate_heuristic_structured_value(
    const HeuristicStructuredValue& value) {
  std::visit(
      [&](const auto& selected) {
        using Value = std::decay_t<decltype(selected)>;
        if constexpr (std::is_same_v<Value, double>) {
          if (!std::isfinite(selected))
            throw_non_finite_heuristic_performance_value();
        } else if constexpr (std::is_same_v<
                                 Value, HeuristicStructuredValue::Array>) {
          for (const auto& item : selected)
            validate_heuristic_structured_value(item);
        } else if constexpr (std::is_same_v<
                                 Value, HeuristicStructuredValue::Object>) {
          for (const auto& [_, item] : selected)
            validate_heuristic_structured_value(item);
        }
      },
      value.value);
}

void validate_heuristic_performance_value(
    const HeuristicPerformanceValue& value) {
  std::visit(
      [](const auto& selected) {
        using Value = std::decay_t<decltype(selected)>;
        if constexpr (std::is_same_v<Value, double>) {
          if (!std::isfinite(selected))
            throw_non_finite_heuristic_performance_value();
        } else if constexpr (std::is_same_v<Value, std::vector<double>>) {
          for (const double item : selected) {
            if (!std::isfinite(item))
              throw_non_finite_heuristic_performance_value();
          }
        } else if constexpr (std::is_same_v<Value,
                                            HeuristicPerformanceSummary>) {
          for (const double item : {selected.mean, selected.median,
                                    selected.minimum, selected.maximum,
                                    selected.stdev, selected.sum}) {
            if (!std::isfinite(item))
              throw_non_finite_heuristic_performance_value();
          }
        } else {
          validate_heuristic_structured_value(selected);
        }
      },
      value);
}

void write_heuristic_structured_value(
    std::ostream& out, const HeuristicStructuredValue& value) {
  std::visit(
      [&](const auto& selected) {
        using Value = std::decay_t<decltype(selected)>;
        if constexpr (std::is_same_v<Value, std::nullptr_t>) {
          out << "null";
        } else if constexpr (std::is_same_v<Value, bool>) {
          out << (selected ? "true" : "false");
        } else if constexpr (std::is_same_v<Value, std::int64_t> ||
                             std::is_same_v<Value, std::uint64_t> ||
                             std::is_same_v<Value, double>) {
          out << selected;
        } else if constexpr (std::is_same_v<Value, std::string>) {
          write_json_string(out, selected);
        } else if constexpr (std::is_same_v<
                                 Value, HeuristicStructuredValue::Array>) {
          out << '[';
          for (std::size_t i = 0; i < selected.size(); ++i) {
            if (i != 0) out << ", ";
            write_heuristic_structured_value(out, selected[i]);
          }
          out << ']';
        } else {
          out << '{';
          std::size_t i = 0;
          for (const auto& [key, item] : selected) {
            if (i != 0) out << ", ";
            write_json_string(out, key);
            out << ": ";
            write_heuristic_structured_value(out, item);
            ++i;
          }
          out << '}';
        }
      },
      value.value);
}

void write_heuristic_performance_value(
    std::ostream& out, const HeuristicPerformanceValue& value) {
  validate_heuristic_performance_value(value);
  std::visit(
      [&](const auto& selected) {
        using Value = std::decay_t<decltype(selected)>;
        if constexpr (std::is_same_v<Value, double>) {
          out << selected;
        } else if constexpr (std::is_same_v<Value, std::vector<double>>) {
          out << '[';
          for (std::size_t i = 0; i < selected.size(); ++i)
            out << selected[i] << (i + 1 < selected.size() ? ", " : "");
          out << ']';
        } else if constexpr (std::is_same_v<Value,
                                            HeuristicPerformanceSummary>) {
          write_heuristic_performance_summary(out, selected);
        } else {
          write_heuristic_structured_value(out, selected);
        }
      },
      value);
}

// Public mean-valued fields preserve double numeric identity even when their
// value is integral. Keep escaping/non-finite handling with the existing JSON
// writers and heuristic performance validation rather than changing old fields.
void write_heuristic_public_double(std::ostream& out, double value) {
  if (!std::isfinite(value)) throw_non_finite_heuristic_performance_value();
  std::ostringstream scalar;
  scalar.imbue(std::locale::classic());
  scalar << std::setprecision(std::numeric_limits<double>::max_digits10)
         << value;
  auto text = scalar.str();
  if (text.find_first_of(".eE") == std::string::npos) text += ".0";
  out << text;
}

void write_heuristics_net(std::ostream& out,
                          const HeuristicsNet& net,
                          const DirectlyFollowsGraph& graph) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  // Validate every typed performance payload before emitting the first byte of
  // this net.  This keeps non-finite values from producing invalid JSON even
  // when they are nested inside an already-aggregated DFG object or a
  // representation retained on an edge/relation statistic.
  if (net.performance_values) {
    for (const auto& [_, value] : *net.performance_values)
      validate_heuristic_performance_value(value);
  }
  for (const auto& edge : net.edges) {
    if (edge.representation_value)
      validate_heuristic_performance_value(*edge.representation_value);
  }
  for (const auto& stat : net.relation_statistics) {
    if (stat.representation_value)
      validate_heuristic_performance_value(*stat.representation_value);
  }
  if (net.variant == HeuristicMinerVariant::kPlusPlus) {
    if (net.plusplus_computed_performance_dfg) {
      for (const auto& [_, value] : *net.plusplus_computed_performance_dfg)
        if (!std::isfinite(value))
          throw_non_finite_heuristic_performance_value();
    }
    for (const auto& [_, value] : net.plusplus_computed_performance_matrix)
      if (!std::isfinite(value))
        throw_non_finite_heuristic_performance_value();
  }
  // PLUSPLUS can retain raw statistics for activities filtered out of the
  // native node table.  The exported local-id table must still identify those
  // name-based records, while graph ids and metadata keep their native shape.
  std::vector<std::string> export_activities = net.activities;
  std::unordered_map<std::string, std::size_t> export_ids;
  if (net.activity_ids_are_local) {
    for (std::size_t i = 0; i < export_activities.size(); ++i)
      export_ids.emplace(export_activities[i], i);
    const auto append_name = [&](const std::string& name) {
      const auto result = export_ids.emplace(name, export_activities.size());
      if (result.second) export_activities.push_back(name);
    };
    for (const auto& stat : net.raw_activity_statistics)
      append_name(stat.activity);
    for (const auto& stat : net.raw_concurrency_statistics) {
      append_name(stat.first);
      append_name(stat.second);
    }
    const auto append_dfg_names = [&](const HeuristicFrequencyDfg& dfg) {
      for (const auto& [pair, _] : dfg) {
        append_name(pair.first);
        append_name(pair.second);
      }
    };
    append_dfg_names(net.raw_dfg);
    append_dfg_names(net.cleaned_dfg);
    append_dfg_names(net.window_two_dfg);
    for (const auto& [triple, _] : net.frequency_triples) {
      const auto& [first, middle, last] = triple;
      append_name(first);
      append_name(middle);
      append_name(last);
    }
    if (net.performance_values) {
      for (const auto& [pair, _] : *net.performance_values) {
        append_name(pair.first);
        append_name(pair.second);
      }
    }
  }
  // Canonical nets share the document-wide activity ids; nets built from a
  // generic activity field keep a self-contained local id space.
  const auto resolve = [&](std::size_t local) {
    if (net.activity_ids_are_local) return local;
    if (local >= net.activities.size()) return local;
    const auto id = graph.activity_id(net.activities[local]);
    return id ? *id : local;
  };
  const auto resolve_name = [&](const std::string& name) {
    if (net.activity_ids_are_local) {
      return export_ids.at(name);
    }
    const auto id = graph.activity_id(name);
    return id ? *id : std::size_t{0};
  };
  const auto write_ids = [&](const std::vector<std::size_t>& locals) {
    out << '[';
    for (std::size_t i = 0; i < locals.size(); ++i) {
      out << resolve(locals[i]) << (i + 1 < locals.size() ? ", " : "");
    }
    out << ']';
  };

  out << "{\"variant\": \""
      << (net.variant == HeuristicMinerVariant::kPlusPlus ? "plusplus"
                                                          : "classic")
      << "\", \"decoration\": \""
      << (net.decoration == HeuristicNetDecoration::kPerformance
              ? "performance"
              : "frequency")
      << "\", \"performance_aggregation\": \"";
  switch (net.performance_aggregation) {
    case HeuristicPerformanceAggregation::kMean: out << "mean"; break;
    case HeuristicPerformanceAggregation::kMedian: out << "median"; break;
    case HeuristicPerformanceAggregation::kMinimum: out << "min"; break;
    case HeuristicPerformanceAggregation::kMaximum: out << "max"; break;
    case HeuristicPerformanceAggregation::kStandardDeviation:
      out << "stdev";
      break;
    case HeuristicPerformanceAggregation::kSum: out << "sum"; break;
    case HeuristicPerformanceAggregation::kRawValues:
      out << "raw_values";
      break;
    case HeuristicPerformanceAggregation::kAll: out << "all"; break;
  }
  out << "\", \"activity_attribute\": ";
  write_json_string(out, net.activity_attribute.empty()
                             ? "concept:name"
                             : net.activity_attribute);
  out << ", \"timestamp_attribute\": ";
  write_json_string(out, net.timestamp_attribute.empty()
                             ? "time:timestamp"
                             : net.timestamp_attribute);
  out << ", \"activity_ids_are_local\": "
      << (net.activity_ids_are_local ? "true" : "false")
      << ", \"activities\": [";
  for (std::size_t i = 0; i < export_activities.size(); ++i) {
    write_activity_label(out, export_activities[i]);
    if (i + 1 < export_activities.size()) out << ", ";
  }
  // Round MP: this net's long lists by columns, when asked for.
  const bool by_columns = lists_by_columns();
  using List = detail::JsonRecordList;
  const auto representation_of = [](const auto& stat) {
    return [&stat](std::ostream& text) {
      if (stat.representation_value) write_heuristic_performance_value(text, *stat.representation_value);
      else text << stat.representation;
    };
  };
  const auto flag = [](bool value) { return value ? "true" : "false"; };
  out << "], \"edges\": ";
  {
    List list(out, by_columns, net.edges.size(),
              {"source", "target", "dependency", "frequency", "representation", "length_two_loop"});
    for (const auto& edge : net.edges)
      list.row(resolve(edge.source), resolve(edge.target), edge.dependency, edge.frequency,
               representation_of(edge), flag(edge.length_two_loop));
    list.finish();
  }
  if (net.performance_values) {
    out << ", \"performance_dfg\": [";
    std::size_t index = 0;
    for (const auto& [pair, value] : *net.performance_values) {
      out << "{\"source\": " << resolve_name(pair.first)
          << ", \"target\": " << resolve_name(pair.second)
          << ", \"value\": ";
      write_heuristic_performance_value(out, value);
      out << '}' << (++index < net.performance_values->size() ? ", " : "");
    }
    out << ']';
  }
  out << ", \"dependency_measures\": ";
  {
    List list(out, by_columns, net.dependency_measures.size(), {"source", "target", "value"});
    for (const auto& measure : net.dependency_measures)
      list.row(resolve(measure.source), resolve(measure.target), measure.value);
    list.finish();
  }
  out << ", \"loop_length_two\": [";
  for (std::size_t i = 0; i < net.loop_length_two.size(); ++i) {
    const auto& loop = net.loop_length_two[i];
    out << "{\"source\": " << resolve(loop.source)
        << ", \"target\": " << resolve(loop.target)
        << ", \"frequency\": " << loop.frequency << '}'
        << (i + 1 < net.loop_length_two.size() ? ", " : "");
  }
  out << "], \"start_activities\": ";
  write_ids(net.start_activities);
  out << ", \"end_activities\": ";
  write_ids(net.end_activities);
  out << ", \"active_activities\": ";
  write_ids(net.active_activities);
  out << ", \"activity_statistics\": [";
  for (std::size_t i = 0; i < net.activity_statistics.size(); ++i) {
    const auto& stat = net.activity_statistics[i];
    out << "{\"activity\": " << resolve(stat.activity)
        << ", \"occurrences\": " << stat.occurrences.to_string()
        << ", \"start_occurrences\": " << stat.start_occurrences
        << ", \"end_occurrences\": " << stat.end_occurrences
        << ", \"mean_sojourn_seconds\": " << stat.mean_sojourn_seconds;
    if (stat.is_start_activity)
      out << ", \"is_start_activity\": "
          << (*stat.is_start_activity ? "true" : "false");
    if (stat.is_end_activity)
      out << ", \"is_end_activity\": "
          << (*stat.is_end_activity ? "true" : "false");
    out << '}' << (i + 1 < net.activity_statistics.size() ? ", " : "");
  }
  out << ']';
  if (net.sojourn_times) {
    out << ", \"sojourn_times\": {";
    std::size_t index = 0;
    for (const auto& [activity, seconds] : *net.sojourn_times) {
      write_activity_label(out, activity);
      out << ": " << seconds
          << (++index < net.sojourn_times->size() ? ", " : "");
    }
    out << '}';
  }
  out << ", \"relation_statistics\": ";
  {
    List list(out, by_columns, net.relation_statistics.size(),
              {"source", "target", "eventually_follows_frequency", "direct_adjacency_frequency",
               "mean_wait_seconds", "raw_frequency", "cleaned_frequency", "representation",
               "length_two_loop", "wait_samples", "median_wait_seconds", "min_wait_seconds",
               "max_wait_seconds", "stdev_wait_seconds", "sum_wait_seconds"});
    for (const auto& stat : net.relation_statistics)
      list.row(resolve(stat.source), resolve(stat.target), stat.eventually_follows_frequency,
               stat.direct_adjacency_frequency, stat.mean_wait_seconds, stat.raw_frequency,
               stat.cleaned_frequency, representation_of(stat), flag(stat.length_two_loop),
               [&](std::ostream& text) {
                 text << '[';
                 for (std::size_t j = 0; j < stat.wait_samples.size(); ++j)
                   text << stat.wait_samples[j] << (j + 1 < stat.wait_samples.size() ? ", " : "");
                 text << ']';
               },
               stat.median_wait_seconds, stat.min_wait_seconds, stat.max_wait_seconds,
               stat.stdev_wait_seconds, stat.sum_wait_seconds);
    list.finish();
  }
  out << ", \"concurrency_statistics\": [";
  for (std::size_t i = 0; i < net.concurrency_statistics.size(); ++i) {
    const auto& stat = net.concurrency_statistics[i];
    out << "{\"first\": " << resolve(stat.first)
        << ", \"second\": " << resolve(stat.second)
        << ", \"frequency\": " << stat.frequency << '}'
        << (i + 1 < net.concurrency_statistics.size() ? ", " : "");
  }
  out << "], \"raw_activity_statistics\": [";
  for (std::size_t i = 0; i < net.raw_activity_statistics.size(); ++i) {
    const auto& stat = net.raw_activity_statistics[i];
    out << "{\"activity\": " << resolve_name(stat.activity)
        << ", \"occurrences\": " << stat.occurrences
        << ", \"mean_sojourn_seconds\": " << stat.mean_sojourn_seconds << '}'
        << (i + 1 < net.raw_activity_statistics.size() ? ", " : "");
  }
  out << "], \"raw_concurrency_statistics\": [";
  for (std::size_t i = 0; i < net.raw_concurrency_statistics.size(); ++i) {
    const auto& stat = net.raw_concurrency_statistics[i];
    out << "{\"first\": " << resolve_name(stat.first)
        << ", \"second\": " << resolve_name(stat.second)
        << ", \"frequency\": " << stat.frequency << '}'
        << (i + 1 < net.raw_concurrency_statistics.size() ? ", " : "");
  }
  const auto write_frequency_dfg = [&](const HeuristicFrequencyDfg& dfg) {
    List list(out, by_columns, dfg.size(), {"source", "target", "count"});
    for (const auto& [pair, count] : dfg) list.row(resolve_name(pair.first), resolve_name(pair.second), count);
    list.finish();
  };
  const auto write_and_measures =
      [&](const std::vector<HeuristicAndMeasure>& measures) {
        List list(out, by_columns, measures.size(), {"activity", "first", "second", "value"});
        for (const auto& measure : measures)
          list.row(resolve(measure.activity), resolve(measure.first), resolve(measure.second), measure.value);
        list.finish();
      };
  out << "], \"raw_dfg\": ";
  write_frequency_dfg(net.raw_dfg);
  out << ", \"cleaned_dfg\": ";
  write_frequency_dfg(net.cleaned_dfg);
  out << ", \"window_two_dfg\": ";
  write_frequency_dfg(net.window_two_dfg);
  out << ", \"frequency_triples\": ";
  {
    List list(out, by_columns, net.frequency_triples.size(), {"first", "middle", "last", "count"});
    for (const auto& [triple, count] : net.frequency_triples) {
      const auto& [first, middle, last] = triple;
      list.row(resolve_name(first), resolve_name(middle), resolve_name(last), count);
    }
    list.finish();
  }
  // The miner's own two tables, under the names of their steps.
  const auto write_public_window_two = [&] {
    List list(out, by_columns, net.window_two_dfg.size(), {"key", "value"});
    for (const auto& entry : net.window_two_dfg)
      list.row([&](std::ostream& text) {
        text << '[';
        write_activity_label(text, entry.first.first);
        text << ", ";
        write_activity_label(text, entry.first.second);
        text << ']';
      }, entry.second);
    list.finish();
  };
  const auto write_public_triples = [&] {
    List list(out, by_columns, net.frequency_triples.size(), {"key", "value"});
    for (const auto& entry : net.frequency_triples)
      list.row([&](std::ostream& text) {
        text << '[';
        write_activity_label(text, std::get<0>(entry.first));
        text << ", ";
        write_activity_label(text, std::get<1>(entry.first));
        text << ", ";
        write_activity_label(text, std::get<2>(entry.first));
        text << ']';
      }, entry.second);
    list.finish();
  };
  if (net.variant == HeuristicMinerVariant::kClassic) {
    out << ", \"classic_public_fields\": {\"dfg_window_2\": ";
    if (net.classic_public_dfg_window_2_present) write_public_window_two();
    else out << "null";
    out << ", \"freq_triples\": ";
    if (net.classic_public_freq_triples_present) write_public_triples();
    else out << "null";
    out << '}';
  }
  if (net.variant == HeuristicMinerVariant::kPlusPlus) {
    out << ", \"plusplus_public_fields\": {\"dfg_window_2\": ";
    if (net.plusplus_public_dfg_window_2_present) write_public_window_two();
    else out << "null";
    out << ", \"freq_triples\": ";
    if (net.plusplus_public_freq_triples_present) write_public_triples();
    else out << "null";
    out << ", \"performance_dfg\": ";
    if (!net.plusplus_computed_performance_dfg) {
      out << "null";
    } else {
      out << '[';
      std::size_t index = 0;
      for (const auto& [pair, mean] : *net.plusplus_computed_performance_dfg) {
        out << "{\"key\": [";
        write_activity_label(out, pair.first);
        out << ", ";
        write_activity_label(out, pair.second);
        out << "], \"value\": ";
        write_heuristic_public_double(out, mean);
        out << '}' << (++index < net.plusplus_computed_performance_dfg->size()
                           ? ", " : "");
      }
      out << ']';
    }
    // The matrix wire view uses nested raw-name keys, unlike the pair-entry
    // DFG array. Empty matrices remain concrete empty JSON objects.
    out << ", \"performance_matrix\": {";
    std::map<std::string, std::map<std::string, double>> matrix;
    for (const auto& [pair, mean] : net.plusplus_computed_performance_matrix)
      matrix[pair.first].emplace(pair.second, mean);
    std::size_t source_index = 0;
    for (const auto& [source, targets] : matrix) {
      write_activity_label(out, source);
      out << ": {";
      std::size_t target_index = 0;
      for (const auto& [target, mean] : targets) {
        write_activity_label(out, target);
        out << ": ";
        write_heuristic_public_double(out, mean);
        if (++target_index < targets.size()) out << ", ";
      }
      out << '}' << (++source_index < matrix.size() ? ", " : "");
    }
    out << "}}";
  }
  out << ", \"and_measures_in\": ";
  write_and_measures(net.and_measures_in);
  out << ", \"and_measures_out\": ";
  write_and_measures(net.and_measures_out);
  const auto write_bundles = [&](const auto& by_activity) {
    out << '[';
    for (std::size_t activity = 0; activity < by_activity.size(); ++activity) {
      out << "{\"activity\": " << resolve(activity) << ", \"bundles\": [";
      for (std::size_t i = 0; i < by_activity[activity].size(); ++i) {
        write_ids(by_activity[activity][i]);
        out << (i + 1 < by_activity[activity].size() ? ", " : "");
      }
      out << "]}" << (activity + 1 < by_activity.size() ? ", " : "");
    }
    out << ']';
  };
  out << ", \"output_bundles\": ";
  write_bundles(net.output_bundles);
  out << ", \"input_bundles\": ";
  write_bundles(net.input_bundles);
  if (net.metadata) {
    const auto write_boundary = [&](const HeuristicBoundaryActivities& value) {
      // Public boundary values are represented as a one-element outer array,
      // preserving whether the selected inner value was a list or map.
      out << '[';
      std::visit(
          [&](const auto& selected) {
            using Value = std::decay_t<decltype(selected)>;
            if constexpr (std::is_same_v<Value, std::vector<std::string>>) {
              out << '[';
              for (std::size_t i = 0; i < selected.size(); ++i) {
                write_activity_label(out, selected[i]);
                if (i + 1 < selected.size()) out << ", ";
              }
              out << ']';
            } else {
              out << '{';
              std::size_t i = 0;
              for (const auto& [name, count] : selected) {
                write_activity_label(out, name);
                out << ": " << count;
                if (++i < selected.size()) out << ", ";
              }
              out << '}';
            }
          },
          value);
      out << ']';
    };
    out << ", \"metadata\": {\"activities\": [";
    for (std::size_t i = 0; i < net.metadata->activities.size(); ++i) {
      write_activity_label(out, net.metadata->activities[i]);
      if (i + 1 < net.metadata->activities.size()) out << ", ";
    }
    out << "], \"activities_occurrences\": {";
    std::size_t occurrence_index = 0;
    for (const auto& [name, count] : net.metadata->activities_occurrences) {
      write_activity_label(out, name);
      out << ": " << count.to_string();
      if (++occurrence_index < net.metadata->activities_occurrences.size())
        out << ", ";
    }
    out << "}, \"start_activities\": ";
    write_boundary(net.metadata->start_activities);
    out << ", \"end_activities\": ";
    write_boundary(net.metadata->end_activities);
    out << '}';
  }
  out << '}';
}

void write_token_replay_marking_domain(std::ostream& out,
                                      const TokenReplayMarkingDomain& domain) {
  out << "{\"places\":[";
  for (std::size_t i = 0; i < domain.places.size(); ++i) {
    if (i) out << ',';
    const auto& p = domain.places[i];
    out << "{\"kind\":\"" << (p.kind == PetriMarkingPlaceKind::kRoot ? "root" : "detached")
        << "\",\"id\":" << p.id << '}';
  }
  out << "],\"detached_places\":[";
  for (std::size_t i = 0; i < domain.detached_places.size(); ++i) {
    if (i) out << ',';
    out << "{\"id\":" << domain.detached_places[i].id << ",\"name\":";
    write_heuristic_structured_value(out, domain.detached_places[i].name);
    out << '}';
  }
  out << "]}";
}

// Without its case (`with_case` false) the entry of any case that replays alike.
void write_token_replay_trace(std::ostream& out,
                              const TokenReplayTraceDiagnostics& trace, bool with_case = true) {
  if (!trace.reached_marking_keys.empty() &&
      trace.reached_marking_keys.size() != trace.reached_marking.size())
    throw std::invalid_argument("reached marking key count must match marking size");
  if (trace.marking_domain && trace.marking_domain->places.size() != trace.reached_marking.size())
    throw std::invalid_argument("reached marking domain must match marking size");
  const auto previous_precision = out.precision(std::numeric_limits<double>::max_digits10);
  out << '{';
  if (with_case) {
    out << "\"trace_index\": " << trace.trace_index << ", \"case_id\": ";
    write_json_string(out, trace.case_id);
    out << ", ";
  }
  out << "\"trace_is_fit\": " << (trace.trace_is_fit ? "true" : "false")
      << ", \"trace_fitness\": " << trace.trace_fitness
      << ", \"produced\": " << trace.produced
      << ", \"consumed\": " << trace.consumed
      << ", \"missing\": " << trace.missing
      << ", \"remaining\": " << trace.remaining
      << ", \"replay_stopped\": " << (trace.replay_stopped ? "true" : "false")
      << ", \"replayed_events\": " << trace.replayed_events;
  const auto numbers = [&](std::string_view name, const auto& values) {
    out << ", ";
    write_json_string(out, name);
    out << ": [";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ", ";
      out << values[i];
    }
    out << ']';
  };
  numbers("activated_transitions", trace.activated_transitions);
  numbers("transitions_with_problems", trace.transitions_with_problems);
  numbers("enabled_transitions", trace.enabled_transitions);
  numbers("reached_marking", trace.reached_marking);
  if (trace.marking_domain) {
    out << ", \"marking_domain\": ";
    write_token_replay_marking_domain(out, *trace.marking_domain);
  }
  if (!trace.reached_marking_order.empty()) numbers("reached_marking_order", trace.reached_marking_order);
  if (!trace.reached_marking_keys.empty()) {
    out << ", \"reached_marking_keys\": [";
    for (std::size_t i = 0; i < trace.reached_marking_keys.size(); ++i) {
      if (i) out << ", ";
      out << (trace.reached_marking_keys[i] ? "true" : "false");
    }
    out << ']';
  }
  numbers("unknown_event_indices", trace.unknown_event_indices);
  out << ", \"event_diagnostics\": [";
  for (std::size_t i = 0; i < trace.event_diagnostics.size(); ++i) {
    if (i) out << ", ";
    const auto& event = trace.event_diagnostics[i];
    out << "{\"event_index\": " << event.event_index;
    numbers("activated_transitions", event.activated_transitions);
    numbers("transitions_with_problems", event.transitions_with_problems);
    out << '}';
  }
  out << ']';
  out << ", \"unknown_activities\": [";
  for (std::size_t i = 0; i < trace.unknown_activities.size(); ++i) {
    if (i) out << ", ";
    write_json_string(out, trace.unknown_activities[i]);
  }
  out << "], \"unknown_activity_is_null\": [";
  for (std::size_t i = 0; i < trace.unknown_activity_is_null.size(); ++i) {
    if (i) out << ", ";
    out << (trace.unknown_activity_is_null[i] ? "true" : "false");
  }
  out << "], \"places\": [";
  for (std::size_t i = 0; i < trace.places.size(); ++i) {
    if (i) out << ", ";
    const auto& place = trace.places[i];
    out << "{\"missing\": " << place.missing
        << ", \"remaining\": " << place.remaining
        << ", \"consumed\": " << place.consumed
        << ", \"produced\": " << place.produced << '}';
  }
  out << "]}";
  out.precision(previous_precision);
}

void write_token_replay_duration_comparison(
    std::ostream& out, const TokenReplayDurationComparison& comparison) {
  const auto previous_precision = out.precision(std::numeric_limits<double>::max_digits10);
  const auto indices = [&](std::string_view name, const auto& values) {
    out << ", ";
    write_json_string(out, name);
    out << ": [";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ", ";
      out << values[i];
    }
    out << ']';
  };
  out << ", \"fit_count\": " << comparison.fit_count
      << ", \"problem_count\": " << comparison.problem_count
      << ", \"fit_median_seconds\": " << comparison.fit_median_seconds
      << ", \"problem_median_seconds\": " << comparison.problem_median_seconds
      << ", \"relative_throughput\": " << comparison.relative_throughput;
  indices("fit_trace_indices", comparison.fit_trace_indices);
  indices("problem_trace_indices", comparison.problem_trace_indices);
  out.precision(previous_precision);
}

void write_token_replay_duration(std::ostream& out,
                                const TokenReplayDurationDiagnostics& diagnostics) {
  out << "{\"timestamp_attribute\": ";
  write_json_string(out, diagnostics.timestamp_attribute);
  out << ", \"transitions\": [";
  for (std::size_t i = 0; i < diagnostics.transitions.size(); ++i) {
    if (i) out << ", ";
    const auto& row = diagnostics.transitions[i];
    out << "{\"transition_index\": " << row.transition_index;
    write_token_replay_duration_comparison(out, row);
    out << '}';
  }
  out << "], \"unknown_activities\": [";
  for (std::size_t i = 0; i < diagnostics.unknown_activities.size(); ++i) {
    if (i) out << ", ";
    const auto& row = diagnostics.unknown_activities[i];
    out << "{\"activity\": ";
    write_json_string(out, row.activity);
    out << ", \"activity_is_null\": " << (row.activity_is_null ? "true" : "false");
    write_token_replay_duration_comparison(out, row);
    out << '}';
  }
  out << "]}";
}

void write_root_cause_model(std::ostream& out, const RootCauseModel& model) {
  const auto previous_precision = out.precision(std::numeric_limits<double>::max_digits10);
  const auto strings = [&](std::string_view name, const auto& values) {
    out << ", ";
    write_json_string(out, name);
    out << ": [";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ", ";
      write_json_string(out, values[i]);
    }
    out << ']';
  };
  const auto numbers = [&](std::string_view name, const auto& values) {
    out << ", ";
    write_json_string(out, name);
    out << ": [";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ", ";
      out << values[i];
    }
    out << ']';
  };
  out << ", \"fit_count\": " << model.fit_count
      << ", \"problem_count\": " << model.problem_count;
  strings("feature_names", model.feature_names);
  strings("classes", model.classes);
  out << ", \"data\": [";
  for (std::size_t row = 0; row < model.data.size(); ++row) {
    if (row) out << ", ";
    out << '[';
    for (std::size_t column = 0; column < model.data[row].size(); ++column) {
      if (column) out << ", ";
      if (std::isfinite(model.data[row][column])) out << model.data[row][column];
      else out << "null";
    }
    out << ']';
  }
  out << ']';
  numbers("target", model.target);
  numbers("source_trace_indices", model.source_trace_indices);
  out << ", \"tree\": [";
  for (std::size_t i = 0; i < model.tree.size(); ++i) {
    if (i) out << ", ";
    const auto& node = model.tree[i];
    out << "{\"feature_index\": " << node.feature_index
        << ", \"threshold\": " << node.threshold
        << ", \"left\": " << node.left << ", \"right\": " << node.right
        << ", \"class_counts\": [" << node.class_counts[0] << ", " << node.class_counts[1]
        << "], \"missing_go_to_left\": " << (node.missing_go_to_left ? "true" : "false")
        << ", \"missing_only\": " << (node.missing_only ? "true" : "false") << '}';
  }
  out << ']';
  out.precision(previous_precision);
}

void write_token_replay_root_cause(
    std::ostream& out, const TokenReplayRootCauseDiagnostics& diagnostics) {
  out << "{\"string_attributes\": [";
  for (std::size_t i = 0; i < diagnostics.options.string_attributes.size(); ++i) {
    if (i) out << ", ";
    write_json_string(out, diagnostics.options.string_attributes[i]);
  }
  out << "], \"numeric_attributes\": [";
  for (std::size_t i = 0; i < diagnostics.options.numeric_attributes.size(); ++i) {
    if (i) out << ", ";
    write_json_string(out, diagnostics.options.numeric_attributes[i]);
  }
  out << "], \"enable_multiplier\": " << (diagnostics.options.enable_multiplier ? "true" : "false")
      << ", \"transitions\": [";
  for (std::size_t i = 0; i < diagnostics.transitions.size(); ++i) {
    if (i) out << ", ";
    const auto& row = diagnostics.transitions[i];
    out << "{\"transition_index\": " << row.transition_index;
    write_root_cause_model(out, row);
    out << '}';
  }
  out << "], \"unknown_activities\": [";
  for (std::size_t i = 0; i < diagnostics.unknown_activities.size(); ++i) {
    if (i) out << ", ";
    const auto& row = diagnostics.unknown_activities[i];
    out << "{\"activity\": ";
    write_json_string(out, row.activity);
    out << ", \"activity_is_null\": " << (row.activity_is_null ? "true" : "false");
    write_root_cause_model(out, row);
    if (row.activity_attribute) {
      out << ", \"activity_attribute\": ";
      write_attribute_detail(out, *row.activity_attribute);
    }
    out << '}';
  }
  out << "]}";
}

void write_finite_or_null(std::ostream& out, double value);

void write_conformance(std::ostream& out,
                       const ConformanceResult& conformance,
                       const DirectlyFollowsGraph& graph,
                       bool fitness_only = false) {
  out << "{\"fitness\": ";
  write_round_trip_double(out, conformance.fitness);
  out << ", \"precision\": ";
  if (fitness_only || !conformance.precision_computed || !conformance.precision_error.empty()) out << "null";
  else write_round_trip_double(out, conformance.precision);
  if (!fitness_only && !conformance.precision_computed)
    out << ", \"precision_incomplete\": true";
  if (!fitness_only && !conformance.precision_error.empty()) {
    out << ", \"precision_error\": ";
    write_json_string(out, conformance.precision_error);
  }
  out << ", \"generalization\": ";
  if (fitness_only) out << "null";
  else write_round_trip_double(out, conformance.generalization);
  out << ", \"simplicity\": ";
  if (fitness_only) out << "null";
  else write_round_trip_double(out, conformance.simplicity);
  out << ", \"fitting_traces\": " << conformance.fitting_traces
      << ", \"trace_count\": " << conformance.trace_count
      << ", \"produced\": " << conformance.produced
      << ", \"consumed\": " << conformance.consumed
      << ", \"missing\": " << conformance.missing
      << ", \"remaining\": " << conformance.remaining
      << ", \"activity_attribute\": ";
  write_json_string(out, conformance.activity_attribute.empty()
                             ? "concept:name"
                             : conformance.activity_attribute);
  out << ", \"variants\": ";
  const auto& variants = conformance.variants;
  // Asked here, not in the lambda: it may run on helper threads.
  const auto* const variant_positions = t_variant_positions;
  const bool omit_traces = t_omit_analysis_traces;
  write_repeated(out, variants.size(), ", ", [&](std::ostream& out, std::size_t i) {
    // A path the answer's "variants" list holds is named by its position
    // there (CompactAnalysisLists).
    if (variant_positions != nullptr && variants[i].null_activity_indices.empty()) {
      std::vector<std::size_t> ids;
      for (const auto& activity : variants[i].activities) {
        const auto id = graph.activity_id(activity);
        if (!id) break;
        ids.push_back(*id);
      }
      const auto found = ids.size() == variants[i].activities.size() ? variant_positions->find(ids)
                                                                      : variant_positions->end();
      if (found != variant_positions->end()) {
        out << "{\"variant\": " << found->second << ", \"count\": " << variants[i].count << ", \"fitness\": ";
        write_finite_or_null(out, variants[i].fitness);
        out << '}';
        return;
      }
    }
    out << "{\"activities\": [";
    for (std::size_t j = 0; j < variants[i].activities.size(); ++j) {
      // Resolve names to the activity ids used elsewhere in the document.
      const bool is_null = std::find(variants[i].null_activity_indices.begin(),
                                    variants[i].null_activity_indices.end(), j) !=
                           variants[i].null_activity_indices.end();
      const auto id = is_null ? std::nullopt : graph.activity_id(variants[i].activities[j]);
      if (id) out << *id;
      else out << "null";
      out << (j + 1 < variants[i].activities.size() ? ", " : "");
    }
    out << ']';
    // The summary without the cases leaves out the names when every step's
    // id names it already (the app reads the id's name then): on BPIC 2019
    // the four models' replays repeated 11,973 paths as text, 45 MB of a
    // 68 MB answer (round LG). The complete answer keeps them.
    bool names_needed = !omit_traces || !variants[i].null_activity_indices.empty();
    for (std::size_t j = 0; !names_needed && j < variants[i].activities.size(); ++j)
      names_needed = !graph.activity_id(variants[i].activities[j]);
    if (names_needed) {
      out << ", \"activity_names\": [";
      for (std::size_t j = 0; j < variants[i].activities.size(); ++j) {
        write_activity_label(out, variants[i].activities[j]);
        out << (j + 1 < variants[i].activities.size() ? ", " : "");
      }
      out << ']';
    }
    if (!variants[i].null_activity_indices.empty()) {
      out << ", \"null_activity_indices\": [";
      for (std::size_t j = 0; j < variants[i].null_activity_indices.size(); ++j) {
        if (j) out << ", ";
        out << variants[i].null_activity_indices[j];
      }
      out << ']';
    }
    out << ", \"count\": " << variants[i].count << ", \"fitness\": ";
    write_finite_or_null(out, variants[i].fitness);
    out << '}';
  }, [&](std::size_t i) { return 1.0 - variants[i].fitness; });
  if (conformance.trace_diagnostics) {
    out << ", \"trace_diagnostics\": ";
    const auto& traces = *conformance.trace_diagnostics;
    if (t_repeated_results_by_reference) {
      const auto list = referenced_list(traces.size(),
          [&](std::ostream& text, std::size_t i) { write_token_replay_trace(text, traces[i], false); },
          [&](std::size_t i) { return 1.0 - traces[i].trace_fitness; });
      const auto listed = list.shown ? list.shown->size() : traces.size();
      out << "{\"case_ids\": [";
      bool counted = true;
      std::vector<std::size_t> indices;
      indices.reserve(listed);
      for (std::size_t n = 0; n < listed; ++n) {
        const auto& trace = traces[list.shown ? (*list.shown)[n] : n];
        if (n) out << ", ";
        write_json_string(out, trace.case_id);
        indices.push_back(trace.trace_index);
        counted = counted && trace.trace_index == n;
      }
      out << "], ";
      if (!counted) {
        out << "\"trace_indices\": ";
        write_numbers(out, indices);
        out << ", ";
      }
      out << "\"entries\": ";
      write_referenced_list(out, list);
      out << '}';
    } else {
      write_repeated(out, traces.size(), ", ",
          [&](std::ostream& text, std::size_t i) { write_token_replay_trace(text, traces[i], true); },
          [](std::size_t) { return 0.0; });
    }
  }
  if (conformance.duration_diagnostics) {
    out << ", \"duration_diagnostics\": ";
    write_token_replay_duration(out, *conformance.duration_diagnostics);
  }
  if (conformance.root_cause_diagnostics) {
    out << ", \"root_cause_diagnostics\": ";
    write_token_replay_root_cause(out, *conformance.root_cause_diagnostics);
  }
  out << '}';
}

std::string_view move_type_name(AlignmentMoveType type) {
  switch (type) {
    case AlignmentMoveType::kSynchronous: return "sync";
    case AlignmentMoveType::kLog: return "log";
    case AlignmentMoveType::kModel: return "model";
  }
  return "sync";
}

// With `by_reference` (round MJ, the app's answer) each distinct move and each
// distinct step is written once, under "move_list" and "step_list", and the
// variants name them by position: "moves": [0, 3, ...] and "path": [0, 1, ...]
// for "activities" and "activity_names". "optimal_alignments" is written only
// where it holds more than the variant's own moves. The moves of 4,366 paths
// were 125 MB written out, of 60 distinct moves.
void write_alignments(std::ostream& out,
                      const AlignmentResult& alignments,
                      const DirectlyFollowsGraph& graph,
                      bool by_reference = false) {
  const auto variant_name = [](AlignmentVariant variant) {
    switch (variant) {
      case AlignmentVariant::kStateEquationAStar: return "state_equation_a_star";
      case AlignmentVariant::kDijkstraNoHeuristics: return "dijkstra_no_heuristics";
      case AlignmentVariant::kDijkstraLessMemory: return "dijkstra_less_memory";
      case AlignmentVariant::kDiscountedAStar: return "discounted_a_star";
      case AlignmentVariant::kGeneratorDijkstraNoHeuristics: return "generator_dijkstra_no_heuristics";
      case AlignmentVariant::kGeneratorDijkstraLessMemory: return "generator_dijkstra_less_memory";
    }
    return "dijkstra_less_memory";
  };
  const auto write_move = [&](std::ostream& out, const AlignmentMove& move) {
    const auto id = graph.activity_id(move.activity);
    out << "{\"type\": \"" << move_type_name(move.type) << "\"";
    // A log or synchronous move reads the event's label, a blank text
    // included (pm4py prints ''; round HJ); only a model move on a silent
    // transition has none.
    if (move.activity.empty() && move.type == AlignmentMoveType::kModel) {
      out << ", \"activity\": null, \"silent\": true";
    } else {
      out << ", \"activity\": ";
      if (id) out << *id;
      else out << "null";
      out << ", \"activity_name\": ";
      // Values named apart with trailing \x1f show as printed (round HK).
      write_activity_label(out, move.activity);
      out << ", \"silent\": false";
    }
    out << '}';
  };
  std::vector<const AlignmentMove*> move_list;
  std::unordered_map<std::string_view, std::size_t> move_numbers[3];  // by type, then activity
  const auto write_moves = [&](std::ostream& out, const std::vector<AlignmentMove>& moves) {
    out << '[';
    for (std::size_t j = 0; j < moves.size(); ++j) {
      if (by_reference) {
        const auto [known, added] =
            move_numbers[static_cast<std::size_t>(moves[j].type)].emplace(moves[j].activity, move_list.size());
        if (added) move_list.push_back(&moves[j]);
        out << known->second;
      } else {
        write_move(out, moves[j]);
      }
      out << (j + 1 < moves.size() ? ", " : "");
    }
    out << ']';
  };
  std::vector<std::string_view> step_list;
  std::unordered_map<std::string_view, std::size_t> step_numbers;
  const auto write_path = [&](std::ostream& out, const std::vector<std::string>& activities) {
    out << "\"path\": [";
    for (std::size_t j = 0; j < activities.size(); ++j) {
      const auto [known, added] = step_numbers.emplace(activities[j], step_list.size());
      if (added) step_list.push_back(activities[j]);
      out << (j ? ", " : "") << known->second;
    }
    out << ']';
  };
  out << "{\"computed\": " << (alignments.computed ? "true" : "false")
      << ", \"exhausted\": " << (alignments.exhausted ? "true" : "false");
  if (!alignments.computed) {
    // An uncomputed result has no fitness or precision: report them as null
    // with the reason, as the evaluation results do, never as the 1.0 the
    // struct defaults hold.
    out << ", \"error\": ";
    write_json_string(out, alignments.exhausted
                               ? "alignment search exhausted"
                               : "alignment not computed: final marking "
                                 "unreachable or invalid alignment options");
    // Which bound stopped an exhausted search: a time limit, or the state
    // bound with time to spare.
    if (alignments.exhausted)
      out << ", \"time_limit_reached\": "
          << (alignments.time_limit_reached ? "true" : "false");
    out << ", \"fitness\": null, \"precision\": null";
  } else {
    out << ", \"fitness\": ";
    write_round_trip_double(out, alignments.fitness);
    out << ", \"precision\": ";
    if (alignments.precision_computed) write_round_trip_double(out, alignments.precision);
    else out << "null, \"precision_incomplete\": true";
  }
  out << ", \"fitting_traces\": " << alignments.fitting_traces
      << ", \"trace_count\": " << alignments.trace_count
      << ", \"total_cost\": " << alignments.total_cost
      << ", \"variant\": \"" << variant_name(alignments.variant) << "\""
      << ", \"activity_attribute\": ";
  write_json_string(out, alignments.activity_attribute.empty()
                             ? "concept:name"
                             : alignments.activity_attribute);
  // Variants set aside at their search bound (skip_unaligned_variants);
  // absent when none was, so default answers keep their shape.
  if (!alignments.unaligned_variants.empty()) {
    std::uint64_t unaligned_traces = 0;
    out << ", \"unaligned_variants\": [";
    for (std::size_t i = 0; i < alignments.unaligned_variants.size(); ++i) {
      const auto& item = alignments.unaligned_variants[i];
      unaligned_traces += item.count;
      out << (i ? ", {" : "{");
      if (by_reference) {
        write_path(out, item.activities);
      } else {
        out << "\"activity_names\": [";
        for (std::size_t j = 0; j < item.activities.size(); ++j) {
          if (j) out << ", ";
          write_activity_label(out, item.activities[j]);
        }
        out << ']';
      }
      out << ", \"count\": " << item.count << ", \"time_limit_reached\": "
          << (item.time_limit_reached ? "true" : "false");
      if (item.total_time_reached) out << ", \"total_time_reached\": true";
      out << '}';
    }
    out << "], \"unaligned_traces\": " << unaligned_traces;
  }
  out
      << ", \"diagnostics\": {\"visited_states\": "
      << alignments.diagnostics.visited_states
      << ", \"queued_states\": " << alignments.diagnostics.queued_states
      << ", \"traversed_arcs\": " << alignments.diagnostics.traversed_arcs
      << ", \"lp_solved\": " << alignments.diagnostics.lp_solved
      << ", \"closed_set_length\": " << alignments.diagnostics.closed_set_length
      << ", \"num_visited_markings\": " << alignments.diagnostics.num_visited_markings
      << "}, \"variants\": ";
  const auto& variants = alignments.variants;
  const auto write_variant = [&](std::ostream& out, std::size_t i) {
    const auto& variant = variants[i];
    out << '{';
    if (by_reference) {
      write_path(out, variant.activities);
    } else {
      out << "\"activities\": [";
      for (std::size_t j = 0; j < variant.activities.size(); ++j) {
        const auto id = graph.activity_id(variant.activities[j]);
        if (id) out << *id;
        else out << "null";
        out << (j + 1 < variant.activities.size() ? ", " : "");
      }
      out << "], \"activity_names\": [";
      for (std::size_t j = 0; j < variant.activities.size(); ++j) {
        write_activity_label(out, variant.activities[j]);
        out << (j + 1 < variant.activities.size() ? ", " : "");
      }
      out << ']';
    }
    out << ", \"count\": " << variant.count << ", \"cost\": " << variant.cost
        << ", \"fitness\": ";
    write_round_trip_double(out, variant.fitness);
    out << ", \"diagnostics\": {\"visited_states\": "
        << variant.diagnostics.visited_states
        << ", \"queued_states\": " << variant.diagnostics.queued_states
        << ", \"traversed_arcs\": " << variant.diagnostics.traversed_arcs
        << ", \"lp_solved\": " << variant.diagnostics.lp_solved
        << ", \"closed_set_length\": " << variant.diagnostics.closed_set_length
        << ", \"num_visited_markings\": " << variant.diagnostics.num_visited_markings
        << "}, \"moves\": ";
    write_moves(out, variant.moves);
    const auto same_moves = [](const std::vector<AlignmentMove>& left, const std::vector<AlignmentMove>& right) {
      return std::equal(left.begin(), left.end(), right.begin(), right.end(),
                        [](const AlignmentMove& a, const AlignmentMove& b) {
                          return a.type == b.type && a.activity == b.activity;
                        });
    };
    if (!by_reference || variant.optimal_alignments.size() != 1 ||
        !same_moves(variant.optimal_alignments.front(), variant.moves)) {
      out << ", \"optimal_alignments\": [";
      for (std::size_t k = 0; k < variant.optimal_alignments.size(); ++k) {
        write_moves(out, variant.optimal_alignments[k]);
        if (k + 1 < variant.optimal_alignments.size()) out << ", ";
      }
      out << ']';
    }
    out << '}';
  };
  if (by_reference) {
    out << '[';
    for (std::size_t i = 0; i < variants.size(); ++i) {
      if (i) out << ", ";
      write_variant(out, i);
    }
    out << ']';
  } else {
    // Asked for the entries to look at alone, those of the greatest cost
    // (round PT): 54,000 paths written out were 308 MB.
    write_repeated(out, variants.size(), ", ", write_variant, [&](std::size_t i) { return variants[i].cost; });
  }
  out << ", \"activity_deviations\": [";
  // The log-level aggregate of the moves above: which activities the model
  // gets wrong, and how, weighted by trace counts.
  const auto deviations = summarize_alignment_moves(alignments);
  for (std::size_t i = 0; i < deviations.size(); ++i) {
    const auto& entry = deviations[i];
    const auto id = graph.activity_id(entry.activity);
    out << "{\"activity\": ";
    if (id) out << *id;
    else out << "null";
    out << ", \"activity_name\": ";
    write_json_string(out, entry.activity);
    out << ", \"synchronous\": " << entry.synchronous
        << ", \"log_moves\": " << entry.log_moves
        << ", \"model_moves\": " << entry.model_moves << '}'
        << (i + 1 < deviations.size() ? ", " : "");
  }
  out << ']';
  if (by_reference) {
    out << ", \"move_list\": [";
    for (std::size_t i = 0; i < move_list.size(); ++i) {
      if (i) out << ", ";
      write_move(out, *move_list[i]);
    }
    out << "], \"step_list\": [";
    for (std::size_t i = 0; i < step_list.size(); ++i) {
      const auto id = graph.activity_id(step_list[i]);
      out << (i ? ", " : "") << "{\"activity\": ";
      if (id) out << *id;
      else out << "null";
      out << ", \"activity_name\": ";
      write_activity_label(out, step_list[i]);
      out << '}';
    }
    out << ']';
  }
  out << '}';
}

// Serializes the log↔model footprint (directly-follows relation) comparison:
// the two headline ratios, the relation counts, and the deviating pairs as
// activity-id pairs so the frontend can name them from the shared registry.
void write_footprints(std::ostream& out, const FootprintResult& footprints,
                      const DirectlyFollowsGraph& graph) {
  const auto pairs = [&](const std::vector<FootprintRelation>& relations) {
    detail::JsonRecordList list(out, lists_by_columns(), relations.size(), {"source", "target"});
    for (const auto& relation : relations) {
      const auto source = graph.activity_id(relation.source);
      const auto target = graph.activity_id(relation.target);
      list.row(source ? *source : 0, target ? *target : 0);
    }
    list.finish();
  };
  out << "{\"fitness\": ";
  write_round_trip_double(out, footprints.fitness);
  out << ", \"precision\": ";
  write_round_trip_double(out, footprints.precision);
  out << ", \"log_relations\": " << footprints.log_relations
      << ", \"model_relations\": " << footprints.model_relations
      << ", \"shared_relations\": " << footprints.shared_relations
      << ", \"exhausted\": " << (footprints.exhausted ? "true" : "false")
      << ", \"log_only\": ";
  pairs(footprints.log_only);
  out << ", \"model_only\": ";
  pairs(footprints.model_only);
  out << '}';
}

// Writes one model's conformance object: whether its net is sound, its
// token-replay result, its footprint comparison, and — when present — its
// alignment result.
void write_model_conformance(std::ostream& out, const ModelConformance& model,
                             const DirectlyFollowsGraph& graph) {
  if (!model.computed) {
    out << "{\"sound\": null, \"computed\": false, \"error\": ";
    write_json_string(out,model.error);
    out << ", \"token_replay\": null, \"footprints\": null}";
    return;
  }
  out << "{\"sound\": " << (model.sound ? "true" : "false");
  // Present only when set: the reachability search stopped at its budget, so
  // `sound: false` means "not decided" rather than "unsound".
  if (!model.sound && model.reachability_exhausted)
    out << ", \"reachability_exhausted\": true";
  out << ", \"token_replay\": ";
  write_conformance(out, model.token_replay, graph);
  out << ", \"footprints\": ";
  write_footprints(out, model.footprints, graph);
  if (model.alignments) {
    out << ", \"alignments\": ";
    write_alignments(out, *model.alignments, graph);
  }
  out << '}';
}

// Writes the per-miner conformance map, keyed by miner id. (The server omits
// alignments here and serves them on demand; the CLI embeds them.) This lets
// the frontend offer any miner against any method.
void write_conformance_models(std::ostream& out,
                              const std::vector<ModelConformance>& models,
                              const DirectlyFollowsGraph& graph) {
  out << '{';
  for (std::size_t i = 0; i < models.size(); ++i) {
    write_json_string(out, models[i].miner);
    out << ": ";
    write_model_conformance(out, models[i], graph);
    out << (i + 1 < models.size() ? ", " : "");
  }
  out << '}';
}

// Writes the activity registry: one stats object per activity, indexed by the
// ids every other part of the document uses.
void write_activity_stats(std::ostream& out,
                          const DirectlyFollowsGraph& graph) {
  out << "[\n";
  const auto& activities = graph.activities();
  for (std::size_t i = 0; i < activities.size(); ++i) {
    const auto& name = activities[i];
    out << "    {\"name\": ";
    // Values printed alike are named apart with trailing \x1f (rounds GM,
    // GQ, GR): shown as printed.
    write_activity_label(out, name);
    out << ", \"count\": " << graph.activity_count(name)
        << ", \"start_count\": " << graph.start_activity_count(name)
        << ", \"end_count\": " << graph.end_activity_count(name)
        << ", \"rework_cases\": " << graph.rework_case_count(name) << '}'
        << (i + 1 < activities.size() ? "," : "") << '\n';
  }
  out << "  ]";
}

// Writes a list of generic attributes as one JSON object; a duplicate key
// (legal in XES, rare in practice) keeps the last value.
void write_attribute_object(std::ostream& out,
                            AttributeView attributes) {
  out << '{';
  for (std::size_t i = 0; i < attributes.size(); ++i) {
    validate_native_na_attribute(attributes[i], "log export JSON");
    write_json_string(out, attributes[i].key);
    out << ": ";
    if (attributes[i].is_null)
      out << "null";
    else
      write_json_string(out, event_attribute_lexical_value(attributes[i]));
    out << (i + 1 < attributes.size() ? ", " : "");
  }
  out << '}';
}

// Per-key tally of a generic attribute: how many carriers (events or cases)
// have it, and how often each value occurs.
struct AttributeKeyStats {
  std::uint64_t carriers = 0;
  detail::CountedTexts value_counts;
};

// No value counted yet. Not a constant of the function that uses it: MSVC does
// not see one in the default of a struct declared inside a lambda.
constexpr auto kNoCountedValue = static_cast<std::size_t>(-1);

// Writes one aggregated attribute field (including its leading separator):
// per key (alphabetical), how many carriers have it — "events" or "cases" —
// and its values by frequency (attribute_stats_entry). The listed values are
// capped so a high-cardinality attribute (an amount, a note) cannot bloat the
// export; `distinct_values` still reports the full count. Writes nothing when
// there are no keys, so old-style documents stay unchanged.
void write_attribute_stats(std::ostream& out,
                           std::string_view field_name,
                           const std::map<std::string, std::string>& keys) {
  if (keys.empty()) return;
  out << ",\n  \"" << field_name << "\": [\n";
  std::size_t written = 0;
  for (const auto& [key, text] : keys) out << text << (++written < keys.size() ? "," : "") << '\n';
  out << "  ]";
}

// What is written of one key: its carriers, how many values, and the most frequent of them.
struct ListedAttribute {
  std::uint64_t carriers = 0;
  std::size_t distinct = 0;
  std::vector<detail::CountedTexts::Entry> values;
};

// The most frequent of `counted`, ties by text, as many as are listed.
std::vector<detail::CountedTexts::Entry> listed_values(const std::vector<detail::CountedTexts::Entry>& counted) {
  constexpr std::size_t kMaxListedValues = 25;
  using Value = detail::CountedTexts::Entry;
  std::vector<Value> values(std::min(counted.size(), kMaxListedValues));
  std::partial_sort_copy(counted.begin(), counted.end(), values.begin(), values.end(),
                         [](const Value& a, const Value& b) {
                           return a.count != b.count ? a.count > b.count : a.text < b.text;
                         });
  return values;
}

ListedAttribute listed_attribute(const AttributeKeyStats& stats) {
  const auto& counted = stats.value_counts.entries();
  return {stats.carriers, counted.size(), listed_values(counted)};
}

// One key's entry in that list.
std::string attribute_stats_entry(const std::string& key, std::string_view carrier_name,
                                  const ListedAttribute& listed) {
  std::ostringstream out;
  out << "    {\"key\": ";
  write_json_string(out, key);
  out << ", \"" << carrier_name << "\": " << listed.carriers
      << ", \"distinct_values\": " << listed.distinct << ", \"values\": [";
  for (std::size_t i = 0; i < listed.values.size(); ++i) {
    out << "{\"value\": ";
    write_json_string(out, listed.values[i].text);
    out << ", \"count\": " << listed.values[i].count << '}'
        << (i + 1 < listed.values.size() ? ", " : "");
  }
  out << "]}";
  return std::move(out).str();
}

// Aggregates the log's generic event attributes into an `"event_attributes"`
// field: per key, how many events carry it and its values by frequency.
void write_event_attribute_stats(std::ostream& out, const EventLog& log) {
  // Round MX: every column is counted and written by one of up to four threads
  // (a table of 220 columns kept one busy for a second). The keys of the first
  // events are dealt out in turn, a later one by its text.
  std::size_t cells = 0;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) cells += event.attributes.size();
  const std::size_t threads =
      std::min<std::size_t>({4, std::max(1U, std::thread::hardware_concurrency()), 1 + cells / 500000});
  // Round NV: a column mostly of values of their own (an amount, a time) takes
  // as long as all others, and three threads waited for the one that had it:
  // each of them counts the values of its part of the hashes instead.
  constexpr std::size_t kLookedAt = 1000;
  std::unordered_map<std::string_view, std::unordered_set<std::string_view>> met;
  std::unordered_map<std::string_view, std::size_t> dealt;
  std::size_t looked = 0;
  for (auto trace = log.traces.begin(); threads > 1 && trace != log.traces.end() && looked < kLookedAt; ++trace)
    for (const auto& event : trace->events) {
      for (const auto& attribute : event.attributes) {
        dealt.emplace(attribute.key.str(), dealt.size() % threads);
        if (!attribute.is_null) met[attribute.key.str()].insert(attribute.value);
      }
      if (++looked == kLookedAt) break;
    }
  std::unordered_set<std::string_view> shared;
  for (const auto& [key, values] : met)
    if (values.size() > kLookedAt / 2) shared.insert(key);
  std::vector<std::map<std::string, ListedAttribute>> listed(threads);
  detail::in_parallel_parts(threads, 1, [&](std::size_t first, std::size_t last) {
    for (std::size_t mine = first; mine < last; ++mine) {
      std::map<std::string, AttributeKeyStats> keys;
      // Round MW: events mostly list the same keys in the same places, often
      // with the value of the event before: each place remembers both.
      using KeyEntry = std::pair<const std::string, AttributeKeyStats>;
      struct Place {
        KeyEntry* key = nullptr;
        std::size_t value = kNoCountedValue;
        // Round NU: the cell of the event before, and whether it is counted
        // here: the events of a case mostly share the very same one.
        const SharedCell* cell = nullptr;
        bool counted = false;
        // Whether every thread counts a part of the key's values.
        bool in_parts = false;
      };
      detail::KeyPlaces<KeyEntry*> known;
      const auto entry_of = [&](const std::string& key) -> KeyEntry* {
        if (threads > 1 && !shared.count(key)) {
          const auto found = dealt.find(key);
          if ((found != dealt.end() ? found->second : std::hash<std::string>{}(key) % threads) != mine) return nullptr;
        }
        return &*keys.try_emplace(key).first;
      };
      std::vector<Place> places;
      for (const auto& trace : log.traces) {
        for (const auto& event : trace.events) {
          std::size_t at = 0;
          for (const auto& cell : event.attributes.cells()) {
            if (at == places.size()) places.emplace_back();
            auto& place = places[at];
            if (place.cell && cell.shares(*place.cell)) {
              ++at;
              if (!place.counted) continue;
              ++place.key->second.carriers;
              place.key->second.value_counts.count(place.value);
              continue;
            }
            place.cell = &cell;
            place.counted = false;
            const auto& attribute = *cell;
            // A key only null cells carry is not listed.
            if (attribute.is_null) {
              ++at;
              continue;
            }
            auto* key = known.at(at++, attribute.key, entry_of);
            if (!key) continue;
            if (key != place.key) place = {key, kNoCountedValue, &cell, false, shared.count(key->first) != 0};
            auto& stats = key->second;
            if (place.in_parts) {
              // The bits that do not say where it stands among the values counted.
              const auto hash = detail::CountedTexts::hash_of(attribute.value);
              if ((static_cast<std::uint64_t>(hash) >> 40) % threads != mine) continue;
              ++stats.carriers;
              place.value = stats.value_counts.at(attribute.value, hash);
              stats.value_counts.count(place.value);
              place.counted = true;
              continue;
            }
            ++stats.carriers;
            if (place.value == kNoCountedValue || attribute.value != stats.value_counts.entries()[place.value].text)
              place.value = stats.value_counts.at(attribute.value);
            stats.value_counts.count(place.value);
            place.counted = true;
          }
        }
      }
      for (const auto& [key, stats] : keys) listed[mine].emplace(key, listed_attribute(stats));
    }
  });
  auto& all = listed.front();
  for (std::size_t t = 1; t < threads; ++t)
    for (auto& [key, part] : listed[t]) {
      const auto [found, first] = all.try_emplace(key, std::move(part));
      if (first) continue;
      auto& whole = found->second;
      whole.carriers += part.carriers;
      whole.distinct += part.distinct;
      whole.values.insert(whole.values.end(), part.values.begin(), part.values.end());
      whole.values = listed_values(whole.values);
    }
  std::map<std::string, std::string> written;
  for (const auto& [key, own] : all)
    if (own.carriers) written.emplace(key, attribute_stats_entry(key, "events", own));
  write_attribute_stats(out, "event_attributes", written);
}

// Aggregates the log's case attributes into a `"case_attributes"` field: per
// key, how many cases carry it and its values by frequency.
void write_case_attribute_stats(std::ostream& out, const EventLog& log) {
  std::map<std::string, AttributeKeyStats> keys;  // ordered, stable export
  for (const auto& trace : log.traces) {
    for (const auto& attribute : trace.attributes) {
      if (attribute.is_null) continue;
      auto& stats = keys[attribute.key];
      ++stats.carriers;
      stats.value_counts.count(stats.value_counts.at(attribute.value));
    }
  }
  std::map<std::string, std::string> written;
  for (const auto& [key, stats] : keys) written.emplace(key, attribute_stats_entry(key, "cases", listed_attribute(stats)));
  write_attribute_stats(out, "case_attributes", written);
}

void write_decision_counts(std::ostream& out,
                           const std::vector<std::uint64_t>& counts) {
  out << '[';
  for (std::size_t i = 0; i < counts.size(); ++i) {
    out << counts[i] << (i + 1 < counts.size() ? ", " : "");
  }
  out << ']';
}

// One decision-tree node, recursively: an internal node carries its split test
// and both subtrees, a leaf its predicted branch; both carry the per-branch
// observation counts the node saw.
void write_decision_node(std::ostream& out,
                         const std::vector<DecisionNode>& nodes,
                         std::size_t index) {
  const auto& node = nodes[index];
  out << "{\"counts\": ";
  write_decision_counts(out, node.branch_counts);
  if (node.then_child < 0) {
    const auto majority = static_cast<std::size_t>(
        std::max_element(node.branch_counts.begin(), node.branch_counts.end()) -
        node.branch_counts.begin());
    out << ", \"branch\": " << majority << '}';
    return;
  }
  out << ", \"key\": ";
  write_json_string(out, node.split.key);
  if (node.split.numeric) {
    out << ", \"threshold\": ";
    write_round_trip_double(out, node.split.threshold);
  } else {
    out << ", \"value\": ";
    write_json_string(out, node.split.value);
  }
  out << ", \"then\": ";
  write_decision_node(out, nodes, static_cast<std::size_t>(node.then_child));
  out << ", \"else\": ";
  write_decision_node(out, nodes, static_cast<std::size_t>(node.else_child));
  out << '}';
}

void write_decisions(std::ostream& out, const DecisionMiningResult& decisions) {
  out << '{';
  if (!decisions.miner.empty()) {
    out << "\"miner\": ";
    write_json_string(out, decisions.miner);
    out << ", ";
  }
  out << "\"activity_attribute\": ";
  write_json_string(out, decisions.activity_attribute.empty()
                             ? "concept:name"
                             : decisions.activity_attribute);
  out << ", \"observed_traces\": " << decisions.observed_traces
      << ", \"replayed_traces\": " << decisions.replayed_traces
      << ", \"aligned_traces\": " << decisions.aligned_traces
      << ", \"alignment_failures\": " << decisions.alignment_failures
      << ", \"trace_count\": " << decisions.trace_count
      << ", \"decision_points\": [";
  for (std::size_t i = 0; i < decisions.decision_points.size(); ++i) {
    const auto& point = decisions.decision_points[i];
    const auto& root = point.nodes.front().branch_counts;
    out << "{\"place\": " << point.place
        << ", \"observations\": " << point.observations
        << ", \"accuracy\": ";
    write_round_trip_double(out, point.accuracy);
    out << ", \"majority_share\": ";
    write_round_trip_double(out, point.majority_share);
    out << ", \"branches\": [";
    for (std::size_t b = 0; b < point.branches.size(); ++b) {
      out << "{\"label\": ";
      write_json_string(out, point.branches[b]);
      out << ", \"count\": " << root[b] << '}'
          << (b + 1 < point.branches.size() ? ", " : "");
    }
    out << "], \"tree\": ";
    write_decision_node(out, point.nodes, 0);
    out << '}' << (i + 1 < decisions.decision_points.size() ? ", " : "");
  }
  out << "]}";
}

// Shortest round-trip seconds: the stream default of six significant digits
// would round any duration above about 11.6 days (1e6 seconds). The plain
// to_chars form picks the shorter of fixed and scientific, so whole seconds
// stay integers (5184007, not 5.184007e+06).
void write_duration_seconds(std::ostream& out, double value) {
  if (value == 0) value = 0;  // no "-0" for a zero-length span
  write_round_trip_double(out, value);
}

void write_duration_stats(std::ostream& out, const DurationStats& stats) {
  out << "{\"count\": " << stats.count << ", \"total\": ";
  write_duration_seconds(out, stats.total);
  out << ", \"mean\": ";
  write_duration_seconds(out, stats.mean);
  out << ", \"median\": ";
  write_duration_seconds(out, stats.median);
  out << ", \"min\": ";
  write_duration_seconds(out, stats.min);
  out << ", \"max\": ";
  write_duration_seconds(out, stats.max);
  out << '}';
}

// The same number as a value of a list written by columns.
auto seconds_of(double seconds) {
  return [seconds](std::ostream& out) { write_duration_seconds(out, seconds); };
}

// The replay decoration of the embedded Petri net: transition and place
// indices match the "petri_net" object it sits next to.
void write_model_decoration(std::ostream& out,
                            const ModelDecoration& decoration) {
  out << "{\"decorated_traces\": " << decoration.decorated_traces
      << ", \"trace_count\": " << decoration.trace_count;
  // Present only when set, so a complete decoration keeps its former shape.
  if (decoration.capped_variants != 0)
    out << ", \"capped_variants\": " << decoration.capped_variants;
  if (!decoration.message.empty()) {
    out << ", \"message\": ";
    write_json_string(out, decoration.message);
  }
  out << ", \"transitions\": [";
  for (std::size_t i = 0; i < decoration.transition_counts.size(); ++i) {
    out << decoration.transition_counts[i]
        << (i + 1 < decoration.transition_counts.size() ? ", " : "");
  }
  out << "], \"places\": [";
  for (std::size_t i = 0; i < decoration.place_counts.size(); ++i) {
    out << "{\"count\": " << decoration.place_counts[i] << ", \"wait\": ";
    write_duration_stats(out, decoration.place_waits[i]);
    out << '}' << (i + 1 < decoration.place_counts.size() ? ", " : "");
  }
  out << "]}";
}

// The spectrum: the pattern's activity names, then one row of instants per
// observation (epoch seconds, one per pattern step, with the case id).
void write_performance_spectrum(std::ostream& out,
                                const PerformanceSpectrum& spectrum) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  const auto variant_name = [&]() -> std::string_view {
    switch (spectrum.variant) {
      case PerformanceSpectrumVariant::kConnected: return "connected";
      case PerformanceSpectrumVariant::kDisconnected: return "disconnected";
      case PerformanceSpectrumVariant::kDataframe: return "dataframe";
      case PerformanceSpectrumVariant::kLog: return "log";
      case PerformanceSpectrumVariant::kDataframeDisconnected:
        return "dataframe_disconnected";
      case PerformanceSpectrumVariant::kLogDisconnected:
        return "log_disconnected";
      case PerformanceSpectrumVariant::kLazyframe:
        return "lazyframe";
      case PerformanceSpectrumVariant::kLazyframeDisconnected:
        return "lazyframe_disconnected";
    }
    throw std::invalid_argument("performance spectrum has unknown variant");
  }();
  out << "{\"variant\": ";
  write_json_string(out, variant_name);
  out << ", \"activities\": [";
  for (std::size_t i = 0; i < spectrum.activities.size(); ++i) {
    write_json_string(out, spectrum.activities[i]);
    out << (i + 1 < spectrum.activities.size() ? ", " : "");
  }
  out << "], \"activity_attribute\": ";
  write_json_string(out, spectrum.activity_attribute);
  out << ", \"timestamp_attribute\": ";
  write_json_string(out, spectrum.timestamp_attribute);
  out << ", \"case_id_attribute\": ";
  write_json_string(out, spectrum.case_id_attribute);
  out << ", \"observations\": [";
  for (std::size_t i = 0; i < spectrum.observations.size(); ++i) {
    const auto& observation = spectrum.observations[i];
    out << "{\"case_id\": ";
    write_json_string(out, observation.case_id);
    out << ", \"pattern_offset\": " << observation.pattern_offset
        << ", \"instants\": [";
    for (std::size_t k = 0; k < observation.instants.size(); ++k) {
      out << observation.instants[k]
          << (k + 1 < observation.instants.size() ? ", " : "");
    }
    out << "], \"activities\": [";
    for (std::size_t k = 0; k < observation.activities.size(); ++k) {
      write_json_string(out, observation.activities[k]);
      out << (k + 1 < observation.activities.size() ? ", " : "");
    }
    out << "]}" << (i + 1 < spectrum.observations.size() ? ", " : "");
  }
  out << "]}";
}

const char* replay_fitness_variant_name(ReplayFitnessVariant variant) {
  switch (variant) {
    case ReplayFitnessVariant::AUTO: return "auto";
    case ReplayFitnessVariant::TOKEN_BASED: return "token_based";
    case ReplayFitnessVariant::ALIGNMENT_BASED: return "alignment_based";
  }
  return "auto";
}

const char* precision_variant_name(PrecisionVariant variant) {
  switch (variant) {
    case PrecisionVariant::AUTO: return "auto";
    case PrecisionVariant::ETCONFORMANCE_TOKEN: return "etconformance_token";
    case PrecisionVariant::ALIGN_ETCONFORMANCE: return "align_etconformance";
    case PrecisionVariant::AUTOMATON_AFTER_ALIGN:
      return "automaton_after_align";
  }
  return "auto";
}

const char* generalization_variant_name(GeneralizationVariant variant) {
  switch (variant) {
    case GeneralizationVariant::GENERALIZATION_TOKEN:
      return "generalization_token";
  }
  return "generalization_token";
}

const char* simplicity_variant_name(SimplicityVariant variant) {
  switch (variant) {
    case SimplicityVariant::ARC_DEGREE: return "arc_degree";
    case SimplicityVariant::EXTENDED_CARDOSO: return "extended_cardoso";
    case SimplicityVariant::EXTENDED_CYCLOMATIC:
      return "extended_cyclomatic";
  }
  return "arc_degree";
}

void write_finite_or_null(std::ostream& out, double value) {
  if (!std::isfinite(value)) { out << "null"; return; }
  if (value == 0 && std::signbit(value)) { out << "-0.0"; return; }
  // Stream defaults round these quality scores to six significant digits.
  // Shortest round-trip text preserves the computed binary64 independently
  // of the caller's stream precision and decimal locale.
  char text[64];
  const auto converted = std::to_chars(text, text + sizeof(text), value,
                                       std::chars_format::general);
  if (converted.ec != std::errc{})
    throw std::runtime_error("cannot format finite quality JSON number");
  out.write(text, converted.ptr - text);
}

void write_replay_fitness(std::ostream& out, const ReplayFitnessResult& result,
                          const DirectlyFollowsGraph* graph) {
  out << "{\"variant\": ";
  write_json_string(out, replay_fitness_variant_name(result.variant));
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"exhausted\": " << (result.exhausted ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  out << ", \"fitness\": ";
  write_finite_or_null(out, result.fitness);
  out << ", \"log_fitness\": ";
  write_finite_or_null(out, result.log_fitness);
  out << ", \"average_trace_fitness\": ";
  write_finite_or_null(out, result.average_trace_fitness);
  out << ", \"percentage_of_fitting_traces\": ";
  write_finite_or_null(out, result.percentage_fit_traces);
  // Keep each evaluator's established compatibility spelling additive to the
  // stable Minera fields. Token replay uses snake_case; alignment evaluation
  // uses camelCase for its two historical summary keys.
  if (result.variant == ReplayFitnessVariant::TOKEN_BASED) {
    out << ", \"perc_fit_traces\": ";
    write_finite_or_null(out, result.percentage_fit_traces);
  } else if (result.variant == ReplayFitnessVariant::ALIGNMENT_BASED) {
    out << ", \"percFitTraces\": ";
    write_finite_or_null(out, result.percentage_fit_traces);
    out << ", \"averageFitness\": ";
    write_finite_or_null(out, result.average_trace_fitness);
  }
  out << ", \"fitting_traces\": " << result.fitting_traces
      << ", \"trace_count\": " << result.trace_count
      << ", \"total_cost\": ";
  write_finite_or_null(out, result.total_cost);
  if (result.variant == ReplayFitnessVariant::ALIGNMENT_BASED &&
      result.decomposed_alignment_result) {
    out << ", \"alignments\": "
        << decomposed_alignment_json(*result.decomposed_alignment_result);
  } else if (graph != nullptr &&
             result.variant == ReplayFitnessVariant::TOKEN_BASED) {
    out << ", \"token_replay\": ";
    write_conformance(out, result.token_result, *graph,
                      result.token_result_is_fitness_only);
  } else if (graph != nullptr &&
             result.variant == ReplayFitnessVariant::ALIGNMENT_BASED) {
    out << ", \"alignments\": ";
    write_alignments(out, result.alignment_result, *graph);
  }
  out << '}';
}

// The compatibility object above is intentionally compact, but cannot retain
// duplicate keys or nested/typed XES data. The detailed representation is
// additive so existing consumers keep working while lossless consumers can
// use the ordered recursive array.
const char* first_class_state_name(FirstClassAttributeState state);
FirstClassAttributeState effective_first_class_state(
    FirstClassAttributeState state, std::string_view value);
void write_attribute_details(std::ostream& out,
                             AttributeView attributes);
void write_optional_attribute_detail(
    std::ostream& out, std::string_view field,
    const std::optional<EventAttribute>& attribute);
void write_projected_metadata(std::ostream& out,
                              const EventDataMetadata& metadata);

void write_precision(std::ostream& out, const PrecisionResult& result,
                     const DirectlyFollowsGraph* graph) {
  out << "{\"variant\": ";
  write_json_string(out, precision_variant_name(result.variant));
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"exhausted\": " << (result.exhausted ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  out << ", \"precision\": ";
  write_finite_or_null(out, result.precision);
  if (graph != nullptr &&
      result.variant == PrecisionVariant::ETCONFORMANCE_TOKEN &&
      !result.token_result_is_precision_only) {
    out << ", \"token_replay\": ";
    write_conformance(out, result.token_result, *graph);
  } else if (graph != nullptr &&
             (result.variant == PrecisionVariant::ALIGN_ETCONFORMANCE ||
              result.variant == PrecisionVariant::AUTOMATON_AFTER_ALIGN) &&
             result.alignment_detail_present) {
    out << ", \"alignments\": ";
    write_alignments(out, result.alignment_result, *graph);
  }
  out << '}';
}

void write_generalization(std::ostream& out,
                          const GeneralizationResult& result) {
  out << "{\"variant\": ";
  write_json_string(out, generalization_variant_name(result.variant));
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  out << ", \"score\": ";
  write_finite_or_null(out, result.generalization);
  out << ", \"executed_transitions\": " << result.executed_transitions
      << ", \"transition_count\": " << result.transition_count
      << ", \"transition_frequencies\": [";
  for (std::size_t i = 0; i < result.transition_frequencies.size(); ++i) {
    if (i != 0) out << ", ";
    out << result.transition_frequencies[i];
  }
  out << "]}";
}

void write_simplicity(std::ostream& out, const SimplicityResult& result) {
  out << "{\"variant\": ";
  write_json_string(out, simplicity_variant_name(result.variant));
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"exhausted\": " << (result.exhausted ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  out << ", \"simplicity\": ";
  write_finite_or_null(out, result.simplicity);
  out << ", \"complexity\": ";
  write_finite_or_null(out, result.complexity);
  out << ", \"value\": ";
  write_finite_or_null(out, result.value);
  out << ", \"vertices\": " << result.vertices
      << ", \"edges\": " << result.edges
      << ", \"strongly_connected_components\": "
      << result.strongly_connected_components << '}';
}

void write_composite(std::ostream& out, const CompositeEvaluationResult& result,
                     const DirectlyFollowsGraph* graph) {
  out << "{\"computed\": " << (result.computed ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  // The public composite contract keeps the complete replay-fitness record
  // under fitness and exposes the historical scalar separately.
  out << ", \"fitness\": ";
  write_replay_fitness(out, result.fitness_details, graph);
  out << ", \"fitness_score\": ";
  write_finite_or_null(out, result.fitness);
  out << ", \"precision\": ";
  write_finite_or_null(out, result.precision);
  out << ", \"generalization\": ";
  write_finite_or_null(out, result.generalization);
  out << ", \"simplicity\": ";
  write_finite_or_null(out, result.simplicity);
  out << ", \"metrics_average_weight\": ";
  write_finite_or_null(out, result.metrics_average_weight);
  out << ", \"metricsAverageWeight\": ";
  write_finite_or_null(out, result.metrics_average_weight);
  out << ", \"fscore\": ";
  write_finite_or_null(out, result.fscore);
  out << ", \"weights\": {\"fitness\": ";
  write_finite_or_null(out, result.fitness_weight);
  out << ", \"precision\": ";
  write_finite_or_null(out, result.precision_weight);
  out << ", \"simplicity\": ";
  write_finite_or_null(out, result.simplicity_weight);
  out << ", \"generalization\": ";
  write_finite_or_null(out, result.generalization_weight);
  out << "}}";
}

void write_emd(std::ostream& out, const EmdResult& result) {
  const char* variant = "exact";
  switch (result.variant) {
    case EmdVariant::EXACT: variant = "exact"; break;
    case EmdVariant::PYEMD: variant = "pyemd"; break;
    default: variant = "unknown"; break;
  }
  out << "{\"variant\": ";
  write_json_string(out, variant);
  out << ", \"distance\": ";
  write_finite_or_null(out, result.distance);
  out << ", \"computed\": " << (result.computed ? "true" : "false")
      << ", \"normalized\": " << (result.normalized ? "true" : "false")
      << ", \"use_fast_emd\": " << (result.use_fast_emd ? "true" : "false")
      << ", \"error\": ";
  if (result.error.empty()) out << "null";
  else write_json_string(out, result.error);
  out << '}';
}

void write_model_evaluation(std::ostream& out, const ModelEvaluation& result,
                            const DirectlyFollowsGraph* graph,
                            bool include_miner) {
  out << '{';
  bool first = true;
  const auto field = [&](std::string_view name, const auto& value) {
    if (!first) out << ", ";
    first = false;
    write_json_string(out, name);
    out << ": ";
    value(out);
  };
  if (include_miner) {
    field("miner", [&](std::ostream& stream) {
      write_json_string(stream, result.miner);
    });
  }
  if (result.replay_fitness) {
    field("replay_fitness", [&](std::ostream& stream) {
      write_replay_fitness(stream, *result.replay_fitness, graph);
    });
  }
  if (result.precision) {
    field("precision", [&](std::ostream& stream) {
      write_precision(stream, *result.precision, graph);
    });
  }
  if (result.generalization) {
    field("generalization", [&](std::ostream& stream) {
      write_generalization(stream, *result.generalization);
    });
  }
  if (result.simplicity) {
    field("simplicity", [&](std::ostream& stream) {
      write_simplicity(stream, *result.simplicity);
    });
  }
  if (result.composite) {
    field("composite", [&](std::ostream& stream) {
      write_composite(stream, *result.composite, graph);
    });
  }
  // Preserve the complete public value's types and float bits alongside the
  // native diagnostic envelope. Exactly one family belongs to this request.
  const auto families = static_cast<int>(result.replay_fitness.has_value()) +
      static_cast<int>(result.precision.has_value()) +
      static_cast<int>(result.generalization.has_value()) +
      static_cast<int>(result.simplicity.has_value()) +
      static_cast<int>(result.composite.has_value());
  if (families == 1) {
    std::optional<std::string> public_result;
    if (result.replay_fitness && result.replay_fitness->computed &&
        result.replay_fitness->variant == ReplayFitnessVariant::TOKEN_BASED)
      public_result = token_replay_fitness_result_json(*result.replay_fitness);
    else if (result.precision && result.precision->computed &&
             result.precision->variant == PrecisionVariant::ETCONFORMANCE_TOKEN)
      public_result = token_precision_result_json(*result.precision);
    else if (result.generalization && result.generalization->computed)
      public_result = token_generalization_result_json(*result.generalization);
    else if (result.simplicity && result.simplicity->computed &&
             result.simplicity->variant == SimplicityVariant::ARC_DEGREE)
      public_result = simplicity_arc_degree_result_json(*result.simplicity);
    else if (result.composite && result.composite->computed)
      public_result = composite_evaluation_result_json(*result.composite);
    if (public_result)
      field("public_result", [&](std::ostream& stream) { stream << *public_result; });
  }
  out << '}';
}

void validate_performance_spectrum(const PerformanceSpectrum& spectrum,
                                   const DirectlyFollowsGraph& graph) {
  if (spectrum.activities.size() < 2) {
    throw std::invalid_argument("performance spectrum pattern must have at least two activities");
  }
  if (spectrum.activity_attribute.empty() ||
      spectrum.timestamp_attribute.empty() ||
      spectrum.case_id_attribute.empty()) {
    throw std::invalid_argument(
        "performance spectrum attribute names must not be empty");
  }
  const bool built_in_activity = activity_alias_key(spectrum.activity_attribute) ||
                                 spectrum.activity_attribute == "concept:name";
  // A pattern activity that never occurs in the log yields no observations
  // (the reference returns an empty points list), so only observed activities
  // must be registered.
  if (built_in_activity) {
    for (const auto& observation : spectrum.observations)
    for (const auto& activity : observation.activities) {
      if (!graph.activity_id(activity)) {
        throw std::invalid_argument("performance spectrum activity is not registered: " + activity);
      }
    }
  }
  const auto is_disconnected = [](PerformanceSpectrumVariant variant) {
    return variant == PerformanceSpectrumVariant::kDisconnected ||
           variant == PerformanceSpectrumVariant::kDataframeDisconnected ||
           variant == PerformanceSpectrumVariant::kLogDisconnected ||
           variant == PerformanceSpectrumVariant::kLazyframeDisconnected;
  };
  if (spectrum.variant != PerformanceSpectrumVariant::kConnected &&
      spectrum.variant != PerformanceSpectrumVariant::kDisconnected &&
      spectrum.variant != PerformanceSpectrumVariant::kDataframe &&
      spectrum.variant != PerformanceSpectrumVariant::kLog &&
      spectrum.variant != PerformanceSpectrumVariant::kDataframeDisconnected &&
      spectrum.variant != PerformanceSpectrumVariant::kLogDisconnected &&
      spectrum.variant != PerformanceSpectrumVariant::kLazyframe &&
      spectrum.variant != PerformanceSpectrumVariant::kLazyframeDisconnected) {
    throw std::invalid_argument("performance spectrum has unknown variant");
  }
  for (const auto& observation : spectrum.observations) {
    if (observation.instants.size() != observation.activities.size()) {
      throw std::invalid_argument("performance spectrum observation vectors have different lengths");
    }
    if (observation.instants.empty()) {
      throw std::invalid_argument("performance spectrum observation cannot be empty");
    }
    if (observation.pattern_offset > spectrum.activities.size() ||
        observation.activities.size() >
            spectrum.activities.size() - observation.pattern_offset) {
      throw std::invalid_argument("performance spectrum observation exceeds pattern bounds");
    }
    if (!is_disconnected(spectrum.variant) &&
        observation.pattern_offset != 0) {
      throw std::invalid_argument("connected performance spectrum observation must have offset zero");
    }
    if (is_disconnected(spectrum.variant) &&
        observation.activities.size() < 2) {
      throw std::invalid_argument("disconnected performance spectrum observation must have at least two activities");
    }
    const auto pattern_begin = spectrum.activities.begin() +
                               static_cast<std::ptrdiff_t>(observation.pattern_offset);
    if (!std::equal(observation.activities.begin(), observation.activities.end(),
                    pattern_begin)) {
      throw std::invalid_argument("performance spectrum observation labels do not match pattern offset");
    }
    for (const double instant : observation.instants) {
      if (!std::isfinite(instant)) {
        throw std::invalid_argument("performance spectrum contains a non-finite instant");
      }
    }
    if (!is_disconnected(spectrum.variant)) {
      if (observation.activities != spectrum.activities) {
        throw std::invalid_argument("connected performance spectrum observation does not match pattern");
      }
    } else if (observation.activities.size() < 2 ||
               observation.activities.size() > spectrum.activities.size()) {
      throw std::invalid_argument("disconnected performance spectrum observation is longer than pattern");
    } else {
      bool contiguous = false;
      for (std::size_t start = 0; start + observation.activities.size() <= spectrum.activities.size(); ++start) {
        if (start != observation.pattern_offset) continue;
        if (std::equal(observation.activities.begin(), observation.activities.end(),
                       spectrum.activities.begin() + static_cast<std::ptrdiff_t>(start))) {
          contiguous = true;
          break;
        }
      }
      if (!contiguous) {
        throw std::invalid_argument("disconnected performance spectrum observation is not a contiguous sub-pattern");
      }
    }
  }
}

std::string_view batch_type_name(BatchType type) {
  switch (type) {
    case BatchType::kSimultaneous: return "simultaneous";
    case BatchType::kBatchingOnStart: return "batching_on_start";
    case BatchType::kBatchingOnEnd: return "batching_on_end";
    case BatchType::kSequential: return "sequential";
    case BatchType::kConcurrent: return "concurrent";
  }
  throw std::invalid_argument("batch discovery contains an unknown batch type");
}

std::string_view batch_variant_name(BatchDiscoveryVariant variant) {
  switch (variant) {
    case BatchDiscoveryVariant::kLog: return "log";
    case BatchDiscoveryVariant::kPandas: return "pandas";
    case BatchDiscoveryVariant::kPolars: return "polars";
  }
  throw std::invalid_argument("batch discovery contains an unknown variant");
}

const std::string* batch_event_value(const Event& event, std::string_view key,
                                     std::string_view kind) {
  if (kind == "activity" &&
      (key.empty() || activity_alias_key(key) || key == "concept:name" ||
       key == event.activity_source_key)) {
    return &event.activity;
  }
  if (kind == "resource" &&
      (key.empty() || key == "resource" || key == "org:resource" ||
       key == event.resource_source_key)) {
    return &event.resource;
  }
  if (kind == "timestamp" &&
      (key.empty() || key == "timestamp" || key == "time:timestamp" ||
       key == event.timestamp_source_key)) {
    return &event.timestamp;
  }
  if (kind == "case" &&
      (key.empty() || key == "case" || key == "case_id" ||
       key == "case:id" || key == "case:concept:name" ||
       key == "concept:name" || key == event.case_id_source_key)) {
    return &event.case_id;
  }
  return event.attribute(key);
}

const std::string* batch_case_value(const Trace& trace, const Event& event,
                                    std::string_view key) {
  if (key.empty() || key == "case_id" || key == "case:id" ||
      key == "case:concept:name" || key == "concept:name" || key == "case") {
    return &trace.case_id;
  }
  // A non-standard case selector is resolved against the exact source event,
  // with trace metadata as a fallback.  This mirrors LOG discovery and is
  // important when events in one trace carry different case labels.
  if (const auto* value = batch_event_value(event, key, "case")) return value;
  if (const auto* value = trace.attribute(key)) return value;
  return nullptr;
}

BatchType classify_batch_events(const std::vector<BatchEvent>& events) {
  const double first_start = events.front().start;
  const double first_complete = events.front().complete;
  bool equal_starts = true, equal_ends = true, simultaneous = true;
  for (const auto& event : events) {
    equal_starts = equal_starts && event.start == first_start;
    equal_ends = equal_ends && event.complete == first_complete;
    simultaneous = simultaneous && event.start == first_start &&
                   event.complete == first_complete;
  }
  if (simultaneous) return BatchType::kSimultaneous;
  if (equal_starts) return BatchType::kBatchingOnStart;
  if (equal_ends) return BatchType::kBatchingOnEnd;
  bool sequential = true;
  for (std::size_t i = 1; i < events.size(); ++i) {
    if (events[i - 1].complete != events[i].start) {
      sequential = false;
      break;
    }
  }
  return sequential ? BatchType::kSequential : BatchType::kConcurrent;
}

void validate_batch_discovery(const BatchDiscovery& discovery,
                              const EventLog& log,
                              const DirectlyFollowsGraph& graph) {
  if (discovery.variant != BatchDiscoveryVariant::kLog &&
      discovery.variant != BatchDiscoveryVariant::kPandas &&
      discovery.variant != BatchDiscoveryVariant::kPolars) {
    throw std::invalid_argument("batch discovery has an unknown variant");
  }
  if (!std::isfinite(discovery.options.merge_distance_seconds) ||
      discovery.options.activity_attribute.empty() ||
      discovery.options.resource_attribute.empty() ||
      discovery.options.timestamp_attribute.empty() ||
      discovery.options.case_id_attribute.empty()) {
    throw std::invalid_argument("batch discovery options are invalid");
  }
  std::set<std::pair<std::size_t, std::size_t>> identities;
  // A CSV frame's log groups by the frame's typed cells ("1.0", NaN; round
  // BO), which the event's text does not spell: a label matches the event's
  // text or str() of its frame cell (the selected column for a role name).
  std::optional<EventLog> frame;
  std::set<std::string> frame_columns;
  if (discovery.variant == BatchDiscoveryVariant::kLog && log.dataframe_columns &&
      log.dataframe_columns->csv_text) {
    frame = dataframe_frame_event_log(log);
    frame_columns = frame_keys(*frame, FrameKeyScope::kEventLog);
  }
  const auto frame_label = [&](std::size_t trace_index, std::size_t event_index, std::string key,
                               const std::string& role_key) -> std::optional<std::string> {
    if (!frame || trace_index >= frame->traces.size() ||
        event_index >= frame->traces[trace_index].events.size())
      return std::nullopt;
    if (!frame_columns.contains(key)) key = role_key;
    if (key.empty() || !frame_columns.contains(key)) return std::nullopt;
    const auto& trace = frame->traces[trace_index];
    const auto cell = frame_scalar(*frame, trace, trace.events[event_index], key, FrameKeyScope::kEventLog);
    return cell ? python::str(*cell) : std::string("nan");
  };
  const auto matches = [&](const std::string* text, const std::string& label, std::size_t trace_index,
                           std::size_t event_index, const std::string& key, const std::string& role_key) {
    if (text && *text == label) return true;
    const auto typed = frame_label(trace_index, event_index, key, role_key);
    return typed && *typed == label;
  };
  std::size_t previous_group_batch_count = std::numeric_limits<std::size_t>::max();
  std::string previous_group_activity;
  std::string previous_group_resource;
  bool previous_group_resource_is_null = false;
  bool first_group = true;
  for (const auto& group : discovery.groups) {
    if (activity_alias_key(discovery.options.activity_attribute) ||
        discovery.options.activity_attribute == "concept:name") {
      if (!graph.activity_id(group.activity)) {
      throw std::invalid_argument("batch discovery activity is not registered: " + group.activity);
      }
    }
    std::size_t total = 0;
    if (group.batch_count != group.batches.size()) {
      throw std::invalid_argument("batch discovery group batch_count does not match batches");
    }
    if (!first_group &&
        (group.batch_count > previous_group_batch_count ||
         (group.batch_count == previous_group_batch_count &&
          std::tie(group.activity, group.resource_is_null, group.resource) >=
              std::tie(previous_group_activity, previous_group_resource_is_null,
                       previous_group_resource)))) {
      throw std::invalid_argument("batch discovery groups are not ordered");
    }
    first_group = false;
    previous_group_batch_count = group.batch_count;
    previous_group_activity = group.activity;
    previous_group_resource = group.resource;
    previous_group_resource_is_null = group.resource_is_null;
    double previous_start = -std::numeric_limits<double>::infinity();
    for (const auto& batch : group.batches) {
      (void)batch_type_name(batch.type);
      // An event that starts after it completes is taken as it is (round
      // BN), so a batch of such events can end before it starts (round BO).
      // A CSV frame's NaN instants (round IK) are pm4py's own bounds.
      if (!t_batch_frame_references && (!std::isfinite(batch.start) || !std::isfinite(batch.complete))) {
        throw std::invalid_argument("batch discovery has invalid batch range");
      }
      if (batch.events.empty() ||
          batch.events.size() < discovery.options.min_batch_size) {
        throw std::invalid_argument("batch discovery batch is smaller than the minimum size");
      }
      if (!t_batch_frame_references && batch.type != classify_batch_events(batch.events)) {
        throw std::invalid_argument("batch discovery type does not match event intervals");
      }
      if (batch.start < previous_start) {
        throw std::invalid_argument("batch discovery batches are not ordered");
      }
      previous_start = batch.start;
      double previous_event_start = -std::numeric_limits<double>::infinity();
      for (const auto& event : batch.events) {
        const bool ordered = event.start <= event.complete && batch.start <= batch.complete;
        if ((!t_batch_frame_references && (!std::isfinite(event.start) || !std::isfinite(event.complete))) ||
            (ordered && (event.start < batch.start || event.complete > batch.complete))) {
          throw std::invalid_argument("batch discovery has invalid event range");
        }
        if (discovery.variant == BatchDiscoveryVariant::kLog && !t_batch_frame_references) {
          if (event.trace_index >= log.traces.size() ||
              event.event_index >= log.traces[event.trace_index].events.size()) {
            throw std::invalid_argument(
                "batch discovery event index is out of range");
          }
          const auto& source =
              log.traces[event.trace_index].events[event.event_index];
          const auto* source_activity = batch_event_value(
              source, discovery.options.activity_attribute, "activity");
          const auto* source_resource = batch_event_value(
              source, discovery.options.resource_attribute, "resource");
          if (!matches(source_activity, group.activity, event.trace_index, event.event_index,
                       discovery.options.activity_attribute, source.activity_source_key) ||
              !matches(source_resource, group.resource, event.trace_index, event.event_index,
                       discovery.options.resource_attribute, source.resource_source_key)) {
            throw std::invalid_argument(
                "batch discovery event does not match its group");
          }
          const auto* source_case = batch_case_value(
              log.traces[event.trace_index], source,
              discovery.options.case_id_attribute);
          if (source_case == nullptr || event.case_id != *source_case) {
            throw std::invalid_argument(
                "batch discovery event case_id does not match source event");
          }
        }
        if (event.start < previous_event_start) {
          throw std::invalid_argument("batch discovery events are not ordered");
        }
        previous_event_start = event.start;
        if (!identities.emplace(event.trace_index, event.event_index).second) {
          throw std::invalid_argument("batch discovery contains a duplicate event identity");
        }
        ++total;
      }
    }
    if (group.event_count != total) {
      throw std::invalid_argument("batch discovery group event_count does not match batches");
    }
  }
}

void write_batch_discovery(std::ostream& out, const BatchDiscovery& discovery,
                           const DirectlyFollowsGraph& graph) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  out << "{\"groups\": [";
  for (std::size_t i = 0; i < discovery.groups.size(); ++i) {
    const auto& group = discovery.groups[i];
    const auto activity = graph.activity_id(group.activity);
    out << "{\"activity\": ";
    if (activity)
      out << *activity;
    else
      out << "null";
    out << ", \"activity_label\": ";
    write_json_string(out, group.activity);
    out << ", \"resource\": ";
    if (group.resource_is_null)
      out << "null";
    else
      write_json_string(out, group.resource);
    out << ", \"event_count\": " << group.event_count
        << ", \"batch_count\": " << group.batch_count << ", \"batches\": [";
    for (std::size_t j = 0; j < group.batches.size(); ++j) {
      const auto& batch = group.batches[j];
      out << "{\"type\": ";
      write_json_string(out, batch_type_name(batch.type));
      // A CSV frame's NaN instant (round IK) is written as null.
      const auto instant = [&](double value) -> std::ostream& {
        if (std::isfinite(value)) return out << value;
        return out << "null";
      };
      out << ", \"start\": ";
      instant(batch.start) << ", \"complete\": ";
      instant(batch.complete) << ", \"events\": [";
      for (std::size_t k = 0; k < batch.events.size(); ++k) {
        const auto& event = batch.events[k];
        out << "{\"start\": ";
        instant(event.start) << ", \"complete\": ";
        instant(event.complete) << ", \"case_id\": ";
        write_json_string(out, event.case_id);
        out << ", \"trace_index\": " << event.trace_index
            << ", \"event_index\": " << event.event_index;
        if (!event.event_id.empty()) {
          out << ", \"event_id\": ";
          write_json_string(out, event.event_id);
        }
        out << "}" << (k + 1 < batch.events.size() ? ", " : "");
      }
      out << "]}" << (j + 1 < group.batches.size() ? ", " : "");
    }
    out << "]}" << (i + 1 < discovery.groups.size() ? ", " : "");
  }
  out << "], \"variant\": ";
  write_json_string(out, batch_variant_name(discovery.variant));
  out << ", \"activity_attribute\": ";
  write_json_string(out, discovery.options.activity_attribute);
  out << ", \"resource_attribute\": ";
  write_json_string(out, discovery.options.resource_attribute);
  out << ", \"timestamp_attribute\": ";
  write_json_string(out, discovery.options.timestamp_attribute);
  out << ", \"case_id_attribute\": ";
  write_json_string(out, discovery.options.case_id_attribute);
  out << ", \"start_timestamp_attribute\": ";
  write_json_string(out, discovery.options.start_timestamp_attribute);
  out << ", \"event_id_attribute\": ";
  write_json_string(out, discovery.options.event_id_attribute);
  out << "}";
}

void write_performance(std::ostream& out, const PerformanceMetrics& performance) {
  out << "{\"timed_traces\": " << performance.timed_traces
      << ", \"case_duration\": ";
  write_duration_stats(out, performance.case_duration);
  out << ", \"case_arrival\": ";
  write_duration_stats(out, performance.case_arrival);
  out << ", \"edges\": ";
  const auto& edges = performance.edges;
  if (lists_by_columns() && edges.size() >= detail::JsonRecordList::kColumnsFrom) {
    detail::JsonRecordList list(out, true, edges.size(),
                                {"source", "target", "stats.count", "stats.total", "stats.mean",
                                 "stats.median", "stats.min", "stats.max"});
    for (const auto& [source, target, stats] : edges)
      list.row(source, target, stats.count, seconds_of(stats.total), seconds_of(stats.mean),
               seconds_of(stats.median), seconds_of(stats.min), seconds_of(stats.max));
    list.finish();
  } else {
    out << '[';
    for (std::size_t i = 0; i < edges.size(); ++i) {
      out << "{\"source\": " << edges[i].source
          << ", \"target\": " << edges[i].target << ", \"stats\": ";
      write_duration_stats(out, edges[i].stats);
      out << '}' << (i + 1 < edges.size() ? ", " : "");
    }
    out << ']';
  }
  if (!performance.edges_error.empty()) {
    out << ", \"edges_error\": ";
    write_json_string(out, performance.edges_error);
  }
  out << ", \"activities\": [";
  // Service times from lifecycle start/complete pairs; sparse, so a log of
  // atomic events emits an empty list.
  const auto& service = performance.activity_service;
  for (std::size_t i = 0; i < service.size(); ++i) {
    out << "{\"activity\": " << service[i].activity << ", \"stats\": ";
    write_duration_stats(out, service[i].stats);
    out << '}' << (i + 1 < service.size() ? ", " : "");
  }
  out << "]}";
}

void write_resources(std::ostream& out, const ResourceNetwork& resources) {
  out << "{\"total_handovers\": " << resources.total_handovers
      << ", \"resources\": [";
  for (std::size_t i = 0; i < resources.resources.size(); ++i) {
    out << "{\"name\": ";
    write_json_string(out, resources.resources[i]);
    out << ", \"event_count\": " << resources.event_counts[i] << '}'
        << (i + 1 < resources.resources.size() ? ", " : "");
  }
  out << "], \"handovers\": ";
  // Round MW: 620 people hand over to one another in 263,000 pairs, 10 MB of
  // a 17 MB answer by rows.
  detail::JsonRecordList list(out, lists_by_columns(), resources.handovers.size(), {"source", "target", "count"});
  for (const auto& handover : resources.handovers) list.row(handover.source, handover.target, handover.count);
  list.finish();
  out << '}';
}

struct ResolvedTemporalProfileEntry {
  std::size_t source = 0;
  std::size_t target = 0;
  std::uint64_t count = 0;
  double mean_seconds = 0.0;
  double standard_deviation_seconds = 0.0;
};

struct ResolvedMinimumSelfDistance {
  std::optional<std::size_t> activity;
  std::uint64_t distance = 0;
  std::vector<std::optional<std::size_t>> witnesses;
};

std::vector<ResolvedMinimumSelfDistance> resolve_minimum_self_distances(
    const MinimumSelfDistances& distances, const DirectlyFollowsGraph& graph) {
  std::vector<ResolvedMinimumSelfDistance> resolved;
  resolved.reserve(distances.size());
  std::map<std::optional<std::size_t>, bool> seen_activities;
  std::optional<std::string> previous_activity;
  bool first = true;
  for (const auto& entry : distances) {
    if (entry.activity_is_null && !entry.activity.empty()) {
      throw std::invalid_argument(
          "minimum self-distance null activity must have empty text");
    }
    const auto label = entry.activity_is_null
                           ? std::optional<std::string>{}
                           : std::optional<std::string>{entry.activity};
    if (!first && label <= previous_activity) {
      throw std::invalid_argument(
          "minimum self-distance JSON activities must be strictly sorted");
    }
    first = false;
    previous_activity = label;
    const auto activity = entry.activity_is_null
                              ? std::optional<std::size_t>{}
                              : graph.activity_id(entry.activity);
    if (!entry.activity_is_null && !activity) {
      throw std::invalid_argument(
          "minimum self-distance activity is not registered in the directly-follows graph: " +
          entry.activity);
    }
    if (!seen_activities.emplace(activity, true).second) {
      throw std::invalid_argument(
          "minimum self-distance JSON contains a duplicate activity");
    }
    if (entry.distance == 0 &&
        (!entry.witnesses.empty() || entry.witnesses_include_null)) {
      throw std::invalid_argument(
          "minimum self-distance zero entries must have empty witnesses");
    }
    // Round KA: the Polars variant's null-case distance (u32 null minus 1,
    // 4294967295) spans no events, so it carries no witness.
    if (entry.distance > 0 && entry.distance != 4294967295u && entry.witnesses.empty() &&
        !entry.witnesses_include_null) {
      throw std::invalid_argument(
          "positive minimum self-distance entries must have witnesses");
    }
    std::vector<std::optional<std::size_t>> witnesses;
    witnesses.reserve(entry.witnesses.size() + entry.witnesses_include_null);
    if (entry.witnesses_include_null) {
      if (entry.activity_is_null) {
        throw std::invalid_argument(
            "minimum self-distance witness cannot equal its activity");
      }
      witnesses.push_back(std::nullopt);
    }
    std::string previous_witness;
    bool first_witness = true;
    for (const auto& witness_name : entry.witnesses) {
      if (!first_witness && witness_name <= previous_witness) {
        throw std::invalid_argument(
            "minimum self-distance witnesses must be strictly sorted");
      }
      first_witness = false;
      previous_witness = witness_name;
      const auto witness = graph.activity_id(witness_name);
      if (!witness) {
        throw std::invalid_argument(
            "minimum self-distance witness is not registered in the directly-follows graph: " +
            witness_name);
      }
      if (activity && *witness == *activity) {
        throw std::invalid_argument(
            "minimum self-distance witness cannot equal its activity");
      }
      witnesses.push_back(*witness);
    }
    resolved.push_back({activity, entry.distance, std::move(witnesses)});
  }
  return resolved;
}

void write_minimum_self_distances(
    std::ostream& out,
    const std::vector<ResolvedMinimumSelfDistance>& distances) {
  out << '[';
  for (std::size_t i = 0; i < distances.size(); ++i) {
    const auto& entry = distances[i];
    out << "{\"activity\": ";
    if (entry.activity) out << *entry.activity; else out << "null";
    out << ", \"distance\": " << entry.distance << ", \"witnesses\": [";
    for (std::size_t j = 0; j < entry.witnesses.size(); ++j) {
      if (entry.witnesses[j]) out << *entry.witnesses[j]; else out << "null";
      out << (j + 1 < entry.witnesses.size() ? ", " : "");
    }
    out << "]}" << (i + 1 < distances.size() ? ", " : "");
  }
  out << ']';
}

std::string_view minimum_self_distance_variant_name(
    MinimumSelfDistanceVariant variant) {
  switch (variant) {
    case MinimumSelfDistanceVariant::kLog: return "log";
    case MinimumSelfDistanceVariant::kPandas: return "pandas";
    case MinimumSelfDistanceVariant::kPolars: return "polars";
  }
  throw std::invalid_argument(
      "minimum self-distance JSON contains an unknown variant");
}

std::vector<ResolvedTemporalProfileEntry> resolve_temporal_profile(
    const TemporalProfile& profile, const DirectlyFollowsGraph& graph) {
  std::vector<ResolvedTemporalProfileEntry> resolved;
  resolved.reserve(profile.entries.size());
  std::map<std::pair<std::size_t, std::size_t>, bool> seen;
  std::pair<std::string, std::string> previous_names;
  bool first = true;
  for (const auto& entry : profile.entries) {
    const auto names = std::make_pair(entry.source, entry.target);
    if (!first && names <= previous_names) {
      throw std::invalid_argument(
          "temporal profile JSON entries must be strictly sorted by source and target");
    }
    first = false;
    previous_names = names;
    const auto source = graph.activity_id(entry.source);
    const auto target = graph.activity_id(entry.target);
    if (!source || !target) {
      throw std::invalid_argument(
          "temporal profile activity is not registered in the directly-follows graph: " +
          entry.source + " -> " + entry.target);
    }
    if (entry.count == 0 || !std::isfinite(entry.mean_seconds) ||
        entry.mean_seconds < 0.0 ||
        !std::isfinite(entry.standard_deviation_seconds) ||
        entry.standard_deviation_seconds < 0.0) {
      throw std::invalid_argument(
          "temporal profile JSON requires a positive count and finite, non-negative timing statistics");
    }
    if (!seen.emplace(std::make_pair(*source, *target), true).second) {
      throw std::invalid_argument(
          "temporal profile JSON contains a duplicate source/target pair");
    }
    resolved.push_back({*source, *target, entry.count, entry.mean_seconds,
                        entry.standard_deviation_seconds});
  }
  return resolved;
}

void write_temporal_profile(
    std::ostream& out,
    const std::vector<ResolvedTemporalProfileEntry>& profile) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  detail::JsonRecordList list(out, lists_by_columns(), profile.size(),
                              {"source", "target", "count", "mean_seconds", "standard_deviation_seconds"});
  for (const auto& entry : profile)
    list.row(entry.source, entry.target, entry.count, entry.mean_seconds, entry.standard_deviation_seconds);
  list.finish();
}

struct ResolvedTransitionSystem {
  std::vector<std::vector<std::optional<std::size_t>>> payload;
  std::vector<std::vector<std::optional<std::size_t>>> name_order;
  std::vector<std::optional<std::size_t>> labels;
};

const char* transition_view_name(TransitionView view) {
  switch (view) {
    case TransitionView::kSequence: return "sequence";
    case TransitionView::kSet: return "set";
    case TransitionView::kMultiset: return "multiset";
  }
  throw std::invalid_argument("transition system has an invalid view");
}

const char* transition_direction_name(TransitionDirection direction) {
  switch (direction) {
    case TransitionDirection::kForward: return "forward";
    case TransitionDirection::kBackward: return "backward";
  }
  throw std::invalid_argument("transition system has an invalid direction");
}

ResolvedTransitionSystem resolve_transition_system(
    const TransitionSystem& system, const EventLog& log,
    const DirectlyFollowsGraph& graph) {
  (void)transition_view_name(system.options().view);
  (void)transition_direction_name(system.options().direction);
  ResolvedTransitionSystem resolved;
  const auto resolve_activity = [&](const TransitionActivity& raw) -> std::optional<std::size_t> {
    const auto activity = transition_activity_shown(raw);
    if (!activity) return std::nullopt;
    const auto id = graph.activity_id(*activity);
    if (!id) throw std::invalid_argument("transition system activity is not registered: " + *activity);
    return *id;
  };
  const auto& states = system.states();
  resolved.payload.reserve(states.size());
  for (std::size_t i = 0; i < states.size(); ++i) {
    const auto& state = states[i];
    if (state.id != i) throw std::invalid_argument("transition system state ids must be contiguous and ordered");
    std::vector<std::optional<std::size_t>> ids;
    ids.reserve(state.payload.size());
    TransitionActivity previous;
    bool first = true;
    for (const auto& activity : state.payload) {
      if (!first && (system.options().view == TransitionView::kSet ||
                     system.options().view == TransitionView::kMultiset) &&
          activity < previous) {
        throw std::invalid_argument("transition system set/multiset payloads must be sorted");
      }
      if (!first && system.options().view == TransitionView::kSet && activity == previous) {
        throw std::invalid_argument("transition system set payloads must be unique");
      }
      first = false;
      previous = activity;
      ids.push_back(resolve_activity(activity));
    }
    resolved.payload.push_back(std::move(ids));
    std::vector<std::optional<std::size_t>> name_order;
    for (const auto& activity : state.name_order) name_order.push_back(resolve_activity(activity));
    resolved.name_order.push_back(std::move(name_order));
    const auto validate_occurrence = [&](const TransitionOccurrence& occurrence) {
      if (occurrence.trace_index >= log.traces.size() ||
          occurrence.event_index >= log.traces[occurrence.trace_index].events.size()) {
        throw std::invalid_argument("transition system occurrence is outside the event log");
      }
    };
    const auto validate_occurrences = [&](const std::vector<TransitionOccurrence>& occurrences) {
      TransitionOccurrence previous{};
      bool first_occurrence = true;
      for (const auto& occurrence : occurrences) {
        validate_occurrence(occurrence);
        if (!first_occurrence && (occurrence.trace_index < previous.trace_index ||
                                  (occurrence.trace_index == previous.trace_index &&
                                   occurrence.event_index <= previous.event_index))) {
          throw std::invalid_argument("transition system occurrence references must be strictly sorted");
        }
        first_occurrence = false;
        previous = occurrence;
      }
    };
    validate_occurrences(state.incoming_occurrences);
    validate_occurrences(state.outgoing_occurrences);
  }
  std::set<std::tuple<std::size_t, std::size_t, TransitionActivity>> seen;
  std::tuple<std::size_t, std::size_t, TransitionActivity> previous_transition;
  bool first_transition = true;
  for (const auto& transition : system.transitions()) {
    if (transition.source >= states.size() || transition.target >= states.size())
      throw std::invalid_argument("transition system transition references an unknown state");
    if (transition.count == 0) throw std::invalid_argument("transition system transition counts must be positive");
    // A missing label of a pandas frame (NaN) equals no other, so pm4py keeps
    // one transition per step it labels (round FY): only those may repeat.
    // So does a typed column's NaN or NaT ("\x1e", "\x1d"; rounds GQ, GR).
    const bool repeatable = !transition.label ||
        (!transition.label->empty() && (transition.label->front() == '\x1e' || transition.label->front() == '\x1d'));
    if (!seen.emplace(transition.source, transition.target, transition.label).second && !repeatable)
      throw std::invalid_argument("transition system contains duplicate transitions");
    const auto transition_key = std::make_tuple(transition.source, transition.target,
                                                transition.label);
    if (!first_transition && (transition_key < previous_transition ||
                              (transition_key == previous_transition && !repeatable)))
      throw std::invalid_argument("transition system transitions must be strictly sorted");
    first_transition = false;
    previous_transition = transition_key;
    resolved.labels.push_back(resolve_activity(transition.label));
    TransitionOccurrence previous{};
    bool first_occurrence = true;
    for (const auto& occurrence : transition.occurrences) {
      if (occurrence.trace_index >= log.traces.size() ||
          occurrence.event_index >= log.traces[occurrence.trace_index].events.size())
        throw std::invalid_argument("transition system occurrence is outside the event log");
      const auto& selector = system.options().activity_attribute.empty()
          ? system.options().activity_key : system.options().activity_attribute;
      if (transition_system_event_activity(log.traces[occurrence.trace_index].events[occurrence.event_index], selector) != transition.label)
        throw std::invalid_argument("transition system occurrence activity does not match its transition label");
      if (!first_occurrence && (occurrence.trace_index < previous.trace_index ||
                                (occurrence.trace_index == previous.trace_index &&
                                 occurrence.event_index <= previous.event_index)))
        throw std::invalid_argument("transition system occurrence references must be strictly sorted");
      first_occurrence = false;
      previous = occurrence;
    }
    if (system.options().include_data && transition.occurrences.size() != transition.count)
      throw std::invalid_argument("transition system transition occurrences must match count when include_data is enabled");
  }
  for (const auto& state : states) {
    for (const auto edge : state.incoming) {
      if (edge >= system.transitions().size() || system.transitions()[edge].target != state.id)
        throw std::invalid_argument("transition system incoming incidence references a different endpoint");
    }
    for (const auto edge : state.outgoing) {
      if (edge >= system.transitions().size() || system.transitions()[edge].source != state.id)
        throw std::invalid_argument("transition system outgoing incidence references a different endpoint");
    }
  }
  return resolved;
}

void write_transition_occurrences(std::ostream& out,
                                  const std::vector<TransitionOccurrence>& occurrences) {
  out << "[";
  for (std::size_t i = 0; i < occurrences.size(); ++i) {
    out << "{\"trace_index\": " << occurrences[i].trace_index
        << ", \"event_index\": " << occurrences[i].event_index << "}"
        << (i + 1 < occurrences.size() ? ", " : "");
  }
  out << "]";
}

void write_transition_system(std::ostream& out, const TransitionSystem& system,
                             const ResolvedTransitionSystem& resolved,
                             const DirectlyFollowsGraph& graph) {
  (void)graph;
  const auto write_activity = [&](const std::optional<std::size_t>& id) {
    if (id) out << *id; else out << "null";
  };
  const auto write_incidence = [&](const std::vector<std::size_t>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) out << values[i] << (i + 1 < values.size() ? ", " : "");
    out << ']';
  };
  const auto& options = system.options();
  out << "{\"name\": \"\", \"view\": \"" << transition_view_name(options.view)
      << "\", \"direction\": \"" << transition_direction_name(options.direction)
      << "\", \"window\": " << options.window
      << ", \"include_data\": " << (options.include_data ? "true" : "false")
      << ", \"states\": [";
  for (std::size_t i = 0; i < system.states().size(); ++i) {
    const auto& state = system.states()[i];
    out << "{\"id\": " << state.id << ", \"payload\": ";
    if (options.view == TransitionView::kMultiset) {
      out << "[";
      for (std::size_t j = 0; j < resolved.payload[i].size();) {
        std::size_t k = j + 1;
        while (k < resolved.payload[i].size() && resolved.payload[i][k] == resolved.payload[i][j]) ++k;
        out << "{\"activity\": "; write_activity(resolved.payload[i][j]);
        out << ", \"count\": " << (k - j) << "}"
            << (k < resolved.payload[i].size() ? ", " : "");
        j = k;
      }
      out << "]";
    } else {
      out << "[";
      for (std::size_t j = 0; j < resolved.payload[i].size(); ++j) {
        write_activity(resolved.payload[i][j]); out << (j + 1 < resolved.payload[i].size() ? ", " : "");
      }
      out << "]";
    }
    out << ", \"in_root\": " << (state.in_root ? "true" : "false") << ", \"name_order\": [";
    for (std::size_t j = 0; j < resolved.name_order[i].size(); ++j) {
      write_activity(resolved.name_order[i][j]); out << (j + 1 < resolved.name_order[i].size() ? ", " : "");
    }
    out << "]";
    out << ", \"incoming\": "; write_incidence(state.incoming);
    out << ", \"outgoing\": "; write_incidence(state.outgoing);
    out << ", \"start_count\": " << state.start_count
        << ", \"end_count\": " << state.end_count;
    if (options.include_data) {
      out << ", \"incoming_occurrences\": "; write_transition_occurrences(out, state.incoming_occurrences);
      out << ", \"outgoing_occurrences\": "; write_transition_occurrences(out, state.outgoing_occurrences);
    }
    out << "}" << (i + 1 < system.states().size() ? ", " : "");
  }
  if (!options.include_data) {
    out << "], \"transitions\": ";
    detail::JsonRecordList list(out, lists_by_columns(), system.transitions().size(),
                                {"source", "target", "activity", "count"});
    for (std::size_t i = 0; i < system.transitions().size(); ++i) {
      const auto& transition = system.transitions()[i];
      list.row(transition.source, transition.target, [&](std::ostream& text) {
        if (resolved.labels[i]) text << *resolved.labels[i];
        else text << "null";
      }, transition.count);
    }
    list.finish();
    out << '}';
    return;
  }
  out << "], \"transitions\": [";
  for (std::size_t i = 0; i < system.transitions().size(); ++i) {
    const auto& transition = system.transitions()[i];
    out << "{\"source\": " << transition.source << ", \"target\": " << transition.target
        << ", \"activity\": "; write_activity(resolved.labels[i]);
    out << ", \"count\": " << transition.count;
    out << ", \"occurrences\": ";
    write_transition_occurrences(out, transition.occurrences);
    out << "}" << (i + 1 < system.transitions().size() ? ", " : "");
  }
  out << "]}";
}

std::size_t dfg_variant_activity_id(
    const DirectlyFollowsGraph& graph, const std::string& activity) {
  const auto id = graph.activity_id(activity);
  if (!id) {
    throw std::invalid_argument(
        "DFG variant activity is not registered: " + activity);
  }
  return *id;
}

// JSON numbers are consumed as IEEE-754 doubles by the frontend. Keep every
// statistical DFG count within the exactly representable integer range before
// writing the document.
constexpr std::uint64_t kMaxJsonSafeInteger = 9007199254740991ULL;

void validate_dfg_count(std::uint64_t count, std::string_view field) {
  if (count > kMaxJsonSafeInteger) {
    throw std::invalid_argument("DFG " + std::string(field) +
                                " exceeds the JSON safe-integer limit");
  }
}

void validate_dfg_performance_statistics(
    const DfgPerformanceStatistics& statistics) {
  validate_dfg_count(statistics.summary.count, "performance summary count");
  // Round GU: on an upload's frame an edge whose durations are all NaN (a
  // NaT start) has NaN aggregates and NaN raw values, written as null.
  const auto finite = [](double value) { return std::isnan(value) || std::isfinite(value); };
  const auto& summary = statistics.summary;
  if (!finite(summary.mean) || !finite(summary.median) ||
      !finite(summary.minimum) || !finite(summary.maximum) ||
      !finite(summary.standard_deviation) || !finite(summary.sum)) {
    throw std::invalid_argument(
        "DFG performance statistics must be finite");
  }
  if (!std::all_of(statistics.raw_values.begin(),
                   statistics.raw_values.end(), finite)) {
    throw std::invalid_argument("DFG performance samples must be finite");
  }
  std::visit(
      [&](const auto& value) {
        using Value = std::decay_t<decltype(value)>;
        if constexpr (std::is_same_v<Value, double>) {
          if (!finite(value)) {
            throw std::invalid_argument(
                "DFG selected performance value must be finite");
          }
        } else if constexpr (std::is_same_v<Value, std::vector<double>>) {
          if (!std::all_of(value.begin(), value.end(), finite)) {
            throw std::invalid_argument(
                "DFG selected performance samples must be finite");
          }
        } else {
          validate_dfg_count(value.count,
                             "selected performance summary count");
          if (!finite(value.mean) || !finite(value.median) ||
              !finite(value.minimum) || !finite(value.maximum) ||
              !finite(value.standard_deviation) || !finite(value.sum)) {
            throw std::invalid_argument(
                "DFG selected performance summary must be finite");
          }
        }
      },
      statistics.value);
}

void validate_dfg_variants(const DfgVariantsAnalysis& variants,
                           const DirectlyFollowsGraph& graph) {
  const auto statistical_variant_for_name =
      [](std::string_view name) -> std::optional<DfgStatisticalVariant> {
    if (name == "native" || name == "frequency" ||
        name == "frequency_greedy") {
      return DfgStatisticalVariant::kNative;
    }
    if (name == "frequency_triples")
      return DfgStatisticalVariant::kFrequencyTriples;
    if (name == "performance" || name == "performance_greedy")
      return DfgStatisticalVariant::kPerformance;
    if (name == "case_attributes")
      return DfgStatisticalVariant::kCaseAttributes;
    if (name == "clean") return DfgStatisticalVariant::kClean;
    if (name == "clean_polars") return DfgStatisticalVariant::kCleanPolars;
    if (name == "clean_time") return DfgStatisticalVariant::kCleanTime;
    return std::nullopt;
  };
  const auto causal_variant_for_name =
      [](std::string_view name) -> std::optional<DfgCausalVariant> {
    if (name == "alpha") return DfgCausalVariant::kAlpha;
    if (name == "heuristic") return DfgCausalVariant::kHeuristic;
    return std::nullopt;
  };
  const auto validate_pair =
      [&](const DfgActivityPair& pair) {
        (void)dfg_variant_activity_id(graph, pair.first);
        (void)dfg_variant_activity_id(graph, pair.second);
      };
  for (const auto& named : variants.statistical) {
    const auto expected_variant = statistical_variant_for_name(named.name);
    if (!expected_variant || *expected_variant != named.analysis.variant) {
      throw std::invalid_argument(
          "DFG statistical variant name and result do not agree");
    }
    const auto& analysis = named.analysis;
    for (const auto& [pair, count] : analysis.frequency_dfg) {
      validate_dfg_count(count, "frequency count");
      validate_pair(pair);
    }
    for (const auto& [triple, count] : analysis.frequency_triples) {
      validate_dfg_count(count, "frequency triple count");
      (void)dfg_variant_activity_id(graph, std::get<0>(triple));
      (void)dfg_variant_activity_id(graph, std::get<1>(triple));
      (void)dfg_variant_activity_id(graph, std::get<2>(triple));
    }
    for (const auto& [pair, statistics] : analysis.performance_dfg) {
      validate_pair(pair);
      validate_dfg_performance_statistics(statistics);
    }
    for (const auto& [pair, attributes] : analysis.case_attributes.edges) {
      validate_pair(pair);
      for (const auto& [attribute, values] : attributes) {
        (void)attribute;
        for (const auto& [value, count] : values) {
          (void)value;
          validate_dfg_count(count, "case-attribute value count");
        }
      }
    }
    for (const auto& [activity, attributes] :
         analysis.case_attributes.nodes) {
      (void)dfg_variant_activity_id(graph, activity);
      for (const auto& [attribute, values] : attributes) {
        (void)attribute;
        for (const auto& [value, count] : values) {
          (void)value;
          validate_dfg_count(count, "case-attribute value count");
        }
      }
    }
    for (const auto& [pair, count] : analysis.clean.graph) {
      validate_dfg_count(count, "clean DFG count");
      validate_pair(pair);
    }
    for (const auto& [activity, count] :
         analysis.clean.start_activities) {
      validate_dfg_count(count, "clean start-activity count");
      (void)dfg_variant_activity_id(graph, activity);
    }
    for (const auto& [activity, count] : analysis.clean.end_activities) {
      validate_dfg_count(count, "clean end-activity count");
      (void)dfg_variant_activity_id(graph, activity);
    }
    for (const auto& [activity, value] : analysis.clean_time) {
      (void)dfg_variant_activity_id(graph, activity);
      if (!std::isfinite(value)) {
        throw std::invalid_argument("DFG clean-time value must be finite");
      }
    }
  }
  for (const auto& named : variants.causal) {
    const auto expected_variant = causal_variant_for_name(named.name);
    if (!expected_variant || *expected_variant != named.analysis.variant) {
      throw std::invalid_argument(
          "DFG causal variant name and result do not agree");
    }
    for (const auto& [pair, value] : named.analysis.relations) {
      validate_pair(pair);
      if (!std::isfinite(value)) {
        throw std::invalid_argument("DFG causal value must be finite");
      }
    }
  }
}

void write_dfg_frequency(std::ostream& out, const DfgFrequency& dfg,
                         const DirectlyFollowsGraph& graph) {
  out << '[';
  std::size_t emitted = 0;
  for (const auto& [pair, count] : dfg) {
    if (emitted++ != 0) out << ", ";
    out << "{\"source\": " << dfg_variant_activity_id(graph, pair.first)
        << ", \"target\": " << dfg_variant_activity_id(graph, pair.second)
        << ", \"count\": " << count << '}';
  }
  out << ']';
}

// A DFG performance number; NaN (the frame path's NaT gaps) as null.
struct DfgNumber {
  double value;
};

std::ostream& operator<<(std::ostream& out, DfgNumber number) {
  if (std::isnan(number.value)) return out << "null";
  return out << number.value;
}

void write_dfg_performance_summary(
    std::ostream& out, const DfgPerformanceSummary& summary) {
  out << "{\"count\": " << summary.count << ", \"mean\": " << DfgNumber{summary.mean}
      << ", \"median\": " << DfgNumber{summary.median}
      << ", \"min\": " << DfgNumber{summary.minimum}
      << ", \"max\": " << DfgNumber{summary.maximum}
      << ", \"stdev\": " << DfgNumber{summary.standard_deviation}
      << ", \"sum\": " << DfgNumber{summary.sum} << '}';
}

void write_double_vector(std::ostream& out,
                         const std::vector<double>& values) {
  out << '[';
  for (std::size_t i = 0; i < values.size(); ++i) {
    out << DfgNumber{values[i]} << (i + 1 < values.size() ? ", " : "");
  }
  out << ']';
}

void write_dfg_performance_value(std::ostream& out,
                                 const DfgPerformanceValue& value) {
  std::visit(
      [&](const auto& selected) {
        using Value = std::decay_t<decltype(selected)>;
        if constexpr (std::is_same_v<Value, double>) {
          out << DfgNumber{selected};
        } else if constexpr (std::is_same_v<Value, std::vector<double>>) {
          write_double_vector(out, selected);
        } else {
          write_dfg_performance_summary(out, selected);
        }
      },
      value);
}

void write_dfg_named_attribute_counts(
    std::ostream& out, const DfgNamedAttributeCounts& attributes) {
  out << '[';
  std::size_t attribute_index = 0;
  for (const auto& [attribute, values] : attributes) {
    if (attribute_index++ != 0) out << ", ";
    out << "{\"attribute\": ";
    write_json_string(out, attribute);
    out << ", \"values\": [";
    std::size_t value_index = 0;
    for (const auto& [value, count] : values) {
      if (value_index++ != 0) out << ", ";
      out << "{\"value\": ";
      write_activity_label(out, value);
      out << ", \"count\": " << count << '}';
    }
    out << "]}";
  }
  out << ']';
}

void write_dfg_statistical_analysis(
    std::ostream& out, const DfgNamedStatisticalAnalysis& named,
    const DirectlyFollowsGraph& graph) {
  out << "{\"variant\": ";
  write_json_string(out, named.name);
  const auto& analysis = named.analysis;
  switch (analysis.variant) {
    case DfgStatisticalVariant::kNative:
      out << ", \"frequency_dfg\": ";
      write_dfg_frequency(out, analysis.frequency_dfg, graph);
      break;
    case DfgStatisticalVariant::kFrequencyTriples: {
      out << ", \"frequency_triples\": [";
      std::size_t emitted = 0;
      for (const auto& [triple, count] : analysis.frequency_triples) {
        if (emitted++ != 0) out << ", ";
        out << "{\"first\": "
            << dfg_variant_activity_id(graph, std::get<0>(triple))
            << ", \"middle\": "
            << dfg_variant_activity_id(graph, std::get<1>(triple))
            << ", \"last\": "
            << dfg_variant_activity_id(graph, std::get<2>(triple))
            << ", \"count\": " << count << '}';
      }
      out << ']';
      break;
    }
    case DfgStatisticalVariant::kPerformance: {
      out << ", \"performance_dfg\": [";
      std::size_t emitted = 0;
      for (const auto& [pair, statistics] : analysis.performance_dfg) {
        if (emitted++ != 0) out << ", ";
        out << "{\"source\": "
            << dfg_variant_activity_id(graph, pair.first)
            << ", \"target\": "
            << dfg_variant_activity_id(graph, pair.second)
            << ", \"summary\": ";
        write_dfg_performance_summary(out, statistics.summary);
        out << ", \"raw_values\": ";
        write_double_vector(out, statistics.raw_values);
        out << ", \"value\": ";
        write_dfg_performance_value(out, statistics.value);
        out << '}';
      }
      out << ']';
      break;
    }
    case DfgStatisticalVariant::kCaseAttributes: {
      out << ", \"case_attributes\": {\"edges\": [";
      std::size_t emitted = 0;
      for (const auto& [pair, attributes] : analysis.case_attributes.edges) {
        if (emitted++ != 0) out << ", ";
        out << "{\"source\": "
            << dfg_variant_activity_id(graph, pair.first)
            << ", \"target\": "
            << dfg_variant_activity_id(graph, pair.second)
            << ", \"attributes\": ";
        write_dfg_named_attribute_counts(out, attributes);
        out << '}';
      }
      out << "], \"nodes\": [";
      emitted = 0;
      for (const auto& [activity, attributes] :
           analysis.case_attributes.nodes) {
        if (emitted++ != 0) out << ", ";
        out << "{\"activity\": "
            << dfg_variant_activity_id(graph, activity)
            << ", \"attributes\": ";
        write_dfg_named_attribute_counts(out, attributes);
        out << '}';
      }
      out << "]}";
      break;
    }
    case DfgStatisticalVariant::kClean:
    case DfgStatisticalVariant::kCleanPolars:
      out << ", \"clean\": {\"dfg\": ";
      write_dfg_frequency(out, analysis.clean.graph, graph);
      out << ", \"start_activities\": [";
      {
        std::size_t emitted = 0;
        for (const auto& [activity, count] :
             analysis.clean.start_activities) {
          if (emitted++ != 0) out << ", ";
          out << "{\"activity\": "
              << dfg_variant_activity_id(graph, activity)
              << ", \"count\": " << count << '}';
        }
      }
      out << "], \"end_activities\": [";
      {
        std::size_t emitted = 0;
        for (const auto& [activity, count] : analysis.clean.end_activities) {
          if (emitted++ != 0) out << ", ";
          out << "{\"activity\": "
              << dfg_variant_activity_id(graph, activity)
              << ", \"count\": " << count << '}';
        }
      }
      out << "]}";
      break;
    case DfgStatisticalVariant::kCleanTime: {
      out << ", \"clean_time\": [";
      std::size_t emitted = 0;
      for (const auto& [activity, value] : analysis.clean_time) {
        if (emitted++ != 0) out << ", ";
        out << "{\"activity\": "
            << dfg_variant_activity_id(graph, activity)
            << ", \"mean_seconds_from_case_start\": " << value << '}';
      }
      out << ']';
      break;
    }
  }
  out << '}';
}

void write_dfg_variants(std::ostream& out,
                        const DfgVariantsAnalysis& variants,
                        const DirectlyFollowsGraph& graph) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  out << "{\"statistical\": [";
  for (std::size_t i = 0; i < variants.statistical.size(); ++i) {
    write_dfg_statistical_analysis(out, variants.statistical[i], graph);
    out << (i + 1 < variants.statistical.size() ? ", " : "");
  }
  out << "], \"causal\": [";
  for (std::size_t i = 0; i < variants.causal.size(); ++i) {
    const auto& named = variants.causal[i];
    out << "{\"variant\": ";
    write_json_string(out, named.name);
    out << ", \"relations\": [";
    std::size_t emitted = 0;
    for (const auto& [pair, value] : named.analysis.relations) {
      if (emitted++ != 0) out << ", ";
      out << "{\"source\": " << dfg_variant_activity_id(graph, pair.first)
          << ", \"target\": " << dfg_variant_activity_id(graph, pair.second)
          << ", \"value\": "
          << std::setprecision(std::numeric_limits<double>::max_digits10)
          << value << '}';
    }
    out << "]}";
    out << (i + 1 < variants.causal.size() ? ", " : "");
  }
  out << "]}";
}

void validate_correlation_mining(
    const CorrelationVariantsAnalysis& variants,
    const DirectlyFollowsGraph& graph) {
  const auto validate_pair = [&](const DfgActivityPair& pair) {
    (void)dfg_variant_activity_id(graph, pair.first);
    (void)dfg_variant_activity_id(graph, pair.second);
  };
  for (const auto& named : variants.variants) {
    std::optional<CorrelationVariant> named_variant;
    if (named.name == "classic") {
      named_variant = CorrelationVariant::kClassic;
    } else if (named.name == "classic_split") {
      named_variant = CorrelationVariant::kClassicSplit;
    } else if (named.name == "trace_based") {
      named_variant = CorrelationVariant::kTraceBased;
    }
    if (!named_variant || *named_variant != named.analysis.variant) {
      throw std::invalid_argument(
          "correlation-miner variant name and result do not agree");
    }
    const auto& analysis = named.analysis;
    if (analysis.frequency_dfg.size() != analysis.performance_dfg.size()) {
      throw std::invalid_argument(
          "correlation frequency/performance DFGs must have the same edges");
    }
    for (const auto& [activity, count] : analysis.activity_counts) {
      (void)dfg_variant_activity_id(graph, activity);
      if (count == 0) {
        throw std::invalid_argument(
            "correlation activity counts must be positive");
      }
    }
    const auto validate_observed_pair = [&](const DfgActivityPair& pair) {
      validate_pair(pair);
      if (!analysis.activity_counts.contains(pair.first) ||
          !analysis.activity_counts.contains(pair.second)) {
        throw std::invalid_argument(
            "correlation edge references an unobserved activity");
      }
    };
    std::map<std::string, std::uint64_t> outgoing;
    std::map<std::string, std::uint64_t> incoming;
    const auto accumulate = [](std::uint64_t& total, std::uint64_t value) {
      if (value > std::numeric_limits<std::uint64_t>::max() - total) {
        throw std::invalid_argument("correlation frequency count overflow");
      }
      total += value;
    };
    for (const auto& [pair, count] : analysis.frequency_dfg) {
      validate_observed_pair(pair);
      if (count == 0 || !analysis.performance_dfg.contains(pair)) {
        throw std::invalid_argument(
            "correlation frequency edge is invalid");
      }
      accumulate(outgoing[pair.first], count);
      accumulate(incoming[pair.second], count);
    }
    for (const auto& [pair, value] : analysis.performance_dfg) {
      validate_observed_pair(pair);
      if (!analysis.frequency_dfg.contains(pair) || !std::isfinite(value) ||
          value < 0.0) {
        throw std::invalid_argument(
            "correlation performance edge is invalid");
      }
    }
    for (const auto& [activity, count] : analysis.activity_counts) {
      if (outgoing[activity] != count || incoming[activity] != count) {
        throw std::invalid_argument(
            "correlation frequency marginals must match activity counts");
      }
    }
    for (const auto& [pair, value] :
         analysis.precede_succeed_probability) {
      validate_observed_pair(pair);
      if (!std::isfinite(value) || value < 0.0 || value > 1.0) {
        throw std::invalid_argument(
            "correlation precede/succeed probability must be finite");
      }
    }
    for (const auto& [pair, value] : analysis.duration_matrix) {
      validate_observed_pair(pair);
      if (!std::isfinite(value) || value < 0.0) {
        throw std::invalid_argument(
            "correlation duration value must be finite");
      }
    }
    const auto matrix_keys =
        [](const std::map<DfgActivityPair, double>& matrix) {
          std::set<DfgActivityPair> keys;
          for (const auto& [pair, value] : matrix) {
            (void)value;
            keys.insert(pair);
          }
          return keys;
        };
    std::set<DfgActivityPair> expected_matrix_pairs;
    for (const auto& [source, source_count] : analysis.activity_counts) {
      (void)source_count;
      for (const auto& [target, target_count] : analysis.activity_counts) {
        (void)target_count;
        expected_matrix_pairs.emplace(source, target);
      }
    }
    if (matrix_keys(analysis.precede_succeed_probability) !=
            expected_matrix_pairs ||
        matrix_keys(analysis.duration_matrix) != expected_matrix_pairs) {
      throw std::invalid_argument(
          "correlation diagnostic matrices must contain every activity pair");
    }
  }
}

void write_correlation_matrix(
    std::ostream& out, const std::map<DfgActivityPair, double>& matrix,
    const DirectlyFollowsGraph& graph, std::string_view value_key) {
  out << '[';
  std::size_t emitted = 0;
  for (const auto& [pair, value] : matrix) {
    if (emitted++ != 0) out << ", ";
    out << "{\"source\": " << dfg_variant_activity_id(graph, pair.first)
        << ", \"target\": " << dfg_variant_activity_id(graph, pair.second)
        << ", ";
    write_json_string(out, value_key);
    out << ": " << value << '}';
  }
  out << ']';
}

void write_correlation_mining(
    std::ostream& out, const CorrelationVariantsAnalysis& variants,
    const DirectlyFollowsGraph& graph) {
  struct RestorePrecision {
    std::ostream& stream;
    std::streamsize precision;
    ~RestorePrecision() { stream.precision(precision); }
  } restore_precision{
      out, out.precision(std::numeric_limits<double>::max_digits10)};
  out << "{\"variants\": [";
  for (std::size_t i = 0; i < variants.variants.size(); ++i) {
    const auto& named = variants.variants[i];
    out << "{\"variant\": ";
    write_json_string(out, named.name);
    out << ", \"activity_counts\": [";
    std::size_t activity_index = 0;
    for (const auto& [activity, count] : named.analysis.activity_counts) {
      if (activity_index++ != 0) out << ", ";
      out << "{\"activity\": "
          << dfg_variant_activity_id(graph, activity)
          << ", \"count\": " << count << '}';
    }
    out << "], \"frequency_dfg\": ";
    write_dfg_frequency(out, named.analysis.frequency_dfg, graph);
    out << ", \"performance_dfg\": [";
    std::size_t emitted = 0;
    for (const auto& [pair, value] : named.analysis.performance_dfg) {
      if (emitted++ != 0) out << ", ";
      out << "{\"source\": " << dfg_variant_activity_id(graph, pair.first)
          << ", \"target\": " << dfg_variant_activity_id(graph, pair.second)
          << ", \"seconds\": " << value << '}';
    }
    out << "], \"precede_succeed_probability\": ";
    write_correlation_matrix(
        out, named.analysis.precede_succeed_probability, graph, "value");
    out << ", \"duration_matrix\": ";
    write_correlation_matrix(
        out, named.analysis.duration_matrix, graph, "value");
    out << '}';
    out << (i + 1 < variants.variants.size() ? ", " : "");
  }
  out << "]}";
}

template <typename Counts>
void validate_overlap_vector(const Counts& counts, const char* name) {
  using Value = typename Counts::value_type;
  for (const auto value : counts) {
    // Native overlap counters are unsigned integers, but retain these checks
    // so the export contract remains safe if a floating-point counter type is
    // supplied by a downstream adapter.
    const auto numeric = static_cast<long double>(value);
    if (!std::isfinite(numeric) ||
        (std::is_signed_v<Value> && value < static_cast<Value>(0))) {
      throw std::invalid_argument(std::string(name) +
                                  " must contain finite non-negative counts");
    }
  }
}

void validate_overlap_counts(
    const EventLog& log,
    const IntervalEventOverlapCounts* interval_event_overlap_counts,
    const CaseOverlapCounts* case_overlap_counts,
    const ConcurrentActivityOverlapResult*
        concurrent_activity_overlap = nullptr) {
  if (interval_event_overlap_counts != nullptr &&
      interval_event_overlap_counts->size() != log.event_count()) {
    throw std::invalid_argument(
        "interval event overlap counts must match event count");
  }
  if (interval_event_overlap_counts != nullptr) {
    validate_overlap_vector(*interval_event_overlap_counts,
                            "interval event overlap counts");
  }
  if (case_overlap_counts != nullptr &&
      case_overlap_counts->size() != log.trace_count()) {
    throw std::invalid_argument("case overlap counts must match trace count");
  }
  if (case_overlap_counts != nullptr) {
    validate_overlap_vector(*case_overlap_counts, "case overlap counts");
  }
  if (concurrent_activity_overlap != nullptr) {
    for (const auto& [pair, count] : *concurrent_activity_overlap) {
      if (pair.first > pair.second) {
        throw std::invalid_argument(
            "concurrent activity overlap pair must be lexicographically ordered");
      }
      const auto numeric = static_cast<long double>(count);
      if (!std::isfinite(numeric) || count < 0) {
        throw std::invalid_argument(
            "concurrent activity overlap counts must be finite non-negative counts");
      }
    }
  }
}

void write_overlap(
    std::ostream& out,
    const IntervalEventOverlapCounts* interval_event_overlap_counts,
    const CaseOverlapCounts* case_overlap_counts,
    const ConcurrentActivityOverlapResult* concurrent_activity_overlap) {
  out << '{';
  bool first = true;
  if (interval_event_overlap_counts != nullptr) {
    out << "\"interval_events\": [";
    for (std::size_t i = 0; i < interval_event_overlap_counts->size(); ++i) {
      if (i != 0) out << ", ";
      out << (*interval_event_overlap_counts)[i];
    }
    out << ']';
    first = false;
  }
  if (case_overlap_counts != nullptr) {
    if (!first) out << ", ";
    out << "\"cases\": [";
    for (std::size_t i = 0; i < case_overlap_counts->size(); ++i) {
      if (i != 0) out << ", ";
      out << (*case_overlap_counts)[i];
    }
    out << ']';
    first = false;
  }
  if (concurrent_activity_overlap != nullptr) {
    if (!first) out << ", ";
    out << "\"concurrent_activities\": [";
    std::size_t emitted = 0;
    for (const auto& [pair, count] : *concurrent_activity_overlap) {
      if (emitted++ != 0) out << ", ";
      out << "{\"first\": ";
      write_json_string(out, pair.first);
      out << ", \"second\": ";
      write_json_string(out, pair.second);
      out << ", \"count\": " << count << '}';
    }
    out << ']';
  }
  out << '}';
}

void validate_petri_presentation(const PetriNetPresentation& net) {
  std::set<std::size_t> places, transitions;
  const auto properties = [](const HeuristicStructuredValue::Object& value) {
    validate_heuristic_structured_value(HeuristicStructuredValue{value});
  };
  properties(net.properties);
  for (const auto& place : net.places) {
    if (!places.insert(place.id).second)
      throw std::invalid_argument("duplicate presented place ID");
    properties(place.properties);
  }
  for (const auto& transition : net.transitions) {
    if (!transitions.insert(transition.id).second)
      throw std::invalid_argument("duplicate presented transition ID");
    properties(transition.properties);
  }
  const auto endpoint = [&](const PetriNodeRef& ref) {
    switch (ref.kind) {
      case PetriNodeKind::kPlace:
        if (places.contains(ref.id)) return;
        break;
      case PetriNodeKind::kTransition:
        if (transitions.contains(ref.id)) return;
        break;
      default:
        throw std::invalid_argument("invalid presented node kind");
    }
    throw std::invalid_argument("unknown presented arc endpoint");
  };
  for (const auto& arc : net.arcs) {
    endpoint(arc.source);
    endpoint(arc.target);
    if (arc.source.kind == arc.target.kind)
      throw std::invalid_argument("presented arc must join opposite node kinds");
    properties(arc.properties);
  }
  const auto marking = [&](const std::vector<PetriSparseMarkingEntry>& entries) {
    std::set<std::size_t> seen;
    for (const auto& entry : entries) {
      if (!places.contains(entry.place_id))
        throw std::invalid_argument("unknown presented marking place");
      if (!seen.insert(entry.place_id).second)
        throw std::invalid_argument("duplicate presented marking place");
    }
  };
  marking(net.initial_marking);
  marking(net.final_marking);
}

void write_petri_presented_ref(std::ostream& out, const PetriNodeRef& ref) {
  out << "{\"kind\":\""
      << (ref.kind == PetriNodeKind::kPlace ? "place" : "transition")
      << "\",\"id\":" << ref.id << '}';
}

}  // namespace

std::string petri_net_presentation_json(const PetriNetPresentation& net) {
  validate_petri_presentation(net);
  std::ostringstream out;
  out.imbue(std::locale::classic());
  // These flags apply only to this API's local stream, including nested props.
  out << std::setprecision(std::numeric_limits<double>::max_digits10)
      << std::showpoint;
  const auto properties = [&](const HeuristicStructuredValue::Object& value) {
    write_heuristic_structured_value(out, HeuristicStructuredValue{value});
  };
  out << "{\"name\":";
  write_json_string(out, net.name);
  out << ",\"properties\":";
  properties(net.properties);
  out << ",\"places\":[";
  for (std::size_t i = 0; i < net.places.size(); ++i) {
    const auto& place = net.places[i];
    if (i) out << ',';
    out << "{\"id\":" << place.id << ",\"name\":";
    write_json_string(out, place.name);
    out << ",\"properties\":";
    properties(place.properties);
    out << '}';
  }
  out << "],\"transitions\":[";
  for (std::size_t i = 0; i < net.transitions.size(); ++i) {
    const auto& transition = net.transitions[i];
    if (i) out << ',';
    out << "{\"id\":" << transition.id << ",\"name\":";
    write_json_string(out, transition.name);
    out << ",\"label\":";
    if (transition.label) write_json_string(out, *transition.label);
    else out << "null";
    out << ",\"properties\":";
    properties(transition.properties);
    out << '}';
  }
  out << "],\"arcs\":[";
  for (std::size_t i = 0; i < net.arcs.size(); ++i) {
    const auto& arc = net.arcs[i];
    if (i) out << ',';
    out << "{\"source\":";
    write_petri_presented_ref(out, arc.source);
    out << ",\"target\":";
    write_petri_presented_ref(out, arc.target);
    out << ",\"weight\":" << (arc.negative_weight && arc.weight ? "-" : "")
        << arc.weight << ",\"properties\":";
    properties(arc.properties);
    out << '}';
  }
  const auto marking = [&](const std::vector<PetriSparseMarkingEntry>& entries) {
    out << '[';
    for (std::size_t i = 0; i < entries.size(); ++i) {
      if (i) out << ',';
      out << "{\"place_id\":" << entries[i].place_id
          << ",\"tokens\":" << entries[i].tokens << '}';
    }
    out << ']';
  };
  out << "],\"initial_marking\":";
  marking(net.initial_marking);
  out << ",\"final_marking\":";
  marking(net.final_marking);
  out << '}';
  return out.str();
}


std::string token_replay_traces_json(
    const std::vector<TokenReplayTraceDiagnostics>& traces,
    TokenReplayVariant variant) {
  if (variant != TokenReplayVariant::kForward && variant != TokenReplayVariant::kBackwards)
    throw std::invalid_argument("unsupported token replay variant");
  std::ostringstream out;
  out << "{\"family\":\"TOKEN_REPLAY\",\"variant\":\""
      << (variant == TokenReplayVariant::kForward ? "forward" : "backwards")
      << "\",\"traces\":[";
  for (std::size_t i = 0; i < traces.size(); ++i) {
    if (i) out << ',';
    write_token_replay_trace(out, traces[i]);
  }
  out << "]}";
  return out.str();
}

namespace {
std::string g_analysis_trace_run_id;
}  // namespace

void set_analysis_trace_run_id(std::string run_id) {
  g_analysis_trace_run_id = std::move(run_id);
}

const std::string& analysis_trace_run_id() { return g_analysis_trace_run_id; }

OmitAnalysisOverview::OmitAnalysisOverview(bool omit)
    : previous_(t_omit_analysis_overview) {
  t_omit_analysis_overview = omit;
}

OmitAnalysisOverview::~OmitAnalysisOverview() { t_omit_analysis_overview = previous_; }

OmitAnalysisTraces::OmitAnalysisTraces(bool omit)
    : previous_(t_omit_analysis_traces) {
  t_omit_analysis_traces = previous_ || omit;
}

OmitAnalysisTraces::~OmitAnalysisTraces() {
  t_omit_analysis_traces = previous_;
}

CompactAnalysisLists::CompactAnalysisLists(bool compact)
    : previous_(t_compact_analysis_lists) {
  t_compact_analysis_lists = previous_ || compact;
}

CompactAnalysisLists::~CompactAnalysisLists() {
  t_compact_analysis_lists = previous_;
}

CaseResultsByReference::CaseResultsByReference(bool by_reference)
    : previous_(t_case_results_by_reference) {
  t_case_results_by_reference = previous_ || by_reference;
}

CaseResultsByReference::~CaseResultsByReference() {
  t_case_results_by_reference = previous_;
}

RepeatedResultsByReference::RepeatedResultsByReference(bool by_reference)
    : previous_(t_repeated_results_by_reference) {
  t_repeated_results_by_reference = previous_ || by_reference;
}

RepeatedResultsByReference::~RepeatedResultsByReference() {
  t_repeated_results_by_reference = previous_;
}

RepeatedResultsAtMost::RepeatedResultsAtMost(std::size_t entries)
    : previous_(t_repeated_results_most) {
  t_repeated_results_most = entries;
}

RepeatedResultsAtMost::~RepeatedResultsAtMost() {
  t_repeated_results_most = previous_;
}

AnalysisBatchFrameReferences::AnalysisBatchFrameReferences(bool frame)
    : previous_(t_batch_frame_references) {
  t_batch_frame_references = previous_ || frame;
}

AnalysisBatchFrameReferences::~AnalysisBatchFrameReferences() {
  t_batch_frame_references = previous_;
}

AnalysisConstraintCaseOrder::AnalysisConstraintCaseOrder(
    const std::vector<std::size_t>* order)
    : previous_(t_constraint_case_order) {
  t_constraint_case_order = order;
}

AnalysisConstraintCaseOrder::~AnalysisConstraintCaseOrder() {
  t_constraint_case_order = previous_;
}

AnalysisDeclareCaseOrder::AnalysisDeclareCaseOrder(const std::vector<std::size_t>* order)
    : previous_(t_declare_case_order) {
  t_declare_case_order = order;
}

AnalysisDeclareCaseOrder::~AnalysisDeclareCaseOrder() {
  t_declare_case_order = previous_;
}

namespace {

// The "traces" array of an analysis document, from "[" to "]": every case
// with its events, activities given as ids of `graph`. analysis_json writes
// these bytes inline unless OmitAnalysisTraces is active; GET /api/traces
// serves the same bytes on demand.
void write_analysis_traces(std::ostream& out, const EventLog& log,
                           const DirectlyFollowsGraph& graph) {
  out << "[\n";
  for (std::size_t i = 0; i < log.traces.size(); ++i) {
    const auto& trace = log.traces[i];
    out << "    {\"case_id\": ";
    write_json_string(out, trace.case_id);
    out << ", \"case_id_state\": ";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(trace.case_id_state,
                                             trace.case_id)));
    out << ", \"case_id_source_key\": ";
    write_json_string(out, trace.case_id_source_key);
    write_optional_attribute_detail(out, "case_id_attribute",
                                    trace.case_id_attribute);
    if (!trace.attributes.empty()) {
      out << ", \"attributes\": ";
      write_attribute_object(out, trace.attributes);
      out << ", \"attribute_details\": ";
      write_attribute_details(out, trace.attributes);
    }
    if (!trace.properties.empty()) {
      out << ", \"properties\": ";
      write_attribute_object(out, trace.properties);
      out << ", \"property_details\": ";
      write_attribute_details(out, trace.properties);
    }
    out << ", \"events\": [";
    for (std::size_t j = 0; j < trace.events.size(); ++j) {
      const auto& event = trace.events[j];
      out << "{\"activity\": " << *graph.activity_id(event.activity)
          << ", \"timestamp\": ";
      write_json_string(out, event.timestamp);
      out << ", \"input_order\": " << event.input_order;
      out << ", \"case_id_state\": ";
      write_json_string(
          out, first_class_state_name(
                   effective_first_class_state(event.case_id_state,
                                               event.case_id)));
      out << ", \"case_id_source_key\": ";
      write_json_string(out, event.case_id_source_key);
      out << ", \"activity_state\": ";
      write_json_string(
          out, first_class_state_name(
                   effective_first_class_state(event.activity_state,
                                               event.activity)));
      out << ", \"activity_source_key\": ";
      write_json_string(out, event.activity_source_key);
      write_optional_attribute_detail(out, "activity_attribute",
                                      event.activity_attribute);
      out << ", \"timestamp_state\": ";
      write_json_string(
          out, first_class_state_name(
                   effective_first_class_state(event.timestamp_state,
                                               event.timestamp)));
      out << ", \"timestamp_source_key\": ";
      write_json_string(out, event.timestamp_source_key);
      write_optional_attribute_detail(out, "timestamp_attribute",
                                      event.timestamp_attribute);
      if (effective_first_class_state(event.resource_state, event.resource) !=
          FirstClassAttributeState::kMissing) {
        out << ", \"resource\": ";
        write_json_string(out, event.resource);
      }
      out << ", \"resource_state\": ";
      write_json_string(
          out, first_class_state_name(
                   effective_first_class_state(event.resource_state,
                                               event.resource)));
      out << ", \"resource_source_key\": ";
      write_json_string(out, event.resource_source_key);
      write_optional_attribute_detail(out, "resource_attribute",
                                      event.resource_attribute);
      if (effective_first_class_state(event.lifecycle_state,
                                      event.lifecycle) !=
          FirstClassAttributeState::kMissing) {
        out << ", \"lifecycle\": ";
        write_json_string(out, event.lifecycle);
      }
      out << ", \"lifecycle_state\": ";
      write_json_string(
          out, first_class_state_name(
                   effective_first_class_state(event.lifecycle_state,
                                               event.lifecycle)));
      out << ", \"lifecycle_source_key\": ";
      write_json_string(out, event.lifecycle_source_key);
      write_optional_attribute_detail(out, "lifecycle_attribute",
                                      event.lifecycle_attribute);
      if (!event.attributes.empty()) {
        out << ", \"attributes\": ";
        write_attribute_object(out, event.attributes);
        out << ", \"attribute_details\": ";
        write_attribute_details(out, event.attributes);
      }
      out << '}' << (j + 1 < trace.events.size() ? ", " : "");
    }
    out << "]}" << (i + 1 < log.traces.size() ? "," : "") << '\n';
  }
  out << "  ]";
}

// Cases worth a thread of their own where a summary goes through a log.
constexpr std::size_t kSummaryCasesPerPart = 4096;

// Round LM-C3: the offsets a log's times are written in, as change points
// ("clock": [[null, 120], [1288486800, 60], ...], seconds and minutes east of
// UTC), so the client shows every derived time (the Timeline, batches, the
// Process cube's hours, the time filter) on the log's own clock without
// loading its cases. Written only when some time carries a non-zero offset:
// UTC logs, logs without offsets and XES (read as wall clock) leave it out.
bool has_nonzero_offset(std::string_view text) {
  while (!text.empty() && (text.back() == ' ' || text.back() == '\t')) text.remove_suffix(1);
  if (text.size() < 16) return false;  // "YYYY-MM-DDTHH:MM" at least
  // "+HH:MM", "+HHMM" or "+HH" at the end, after the time.
  for (const std::size_t width : {std::size_t{6}, std::size_t{5}, std::size_t{3}}) {
    if (text.size() < width + 16) continue;
    const auto tail = text.substr(text.size() - width);
    if (tail[0] != '+' && tail[0] != '-') continue;
    if (width == 6 && tail[3] != ':') continue;
    bool digits = true, zero = true;
    for (std::size_t i = 1; i < tail.size(); ++i) {
      if (width == 6 && i == 3) continue;
      if (tail[i] < '0' || tail[i] > '9') { digits = false; break; }
      if (tail[i] != '0') zero = false;
    }
    if (digits) return !zero;
  }
  return false;
}

// `offsets`: whether some time carries a non-zero offset.
void write_trace_summary_clock(std::ostream& out, const EventLog& log, bool offsets) {
  if (!offsets) return;
  // Round NU: the times are read on several threads.
  using Sample = std::pair<std::int64_t, std::int32_t>;
  std::map<std::size_t, std::vector<Sample>> parts;  // by their first case
  std::mutex adding;
  detail::in_parallel_parts(log.traces.size(), kSummaryCasesPerPart, [&](std::size_t begin, std::size_t end) {
    std::vector<Sample> own;
    for (std::size_t t = begin; t < end; ++t)
      for (const auto& event : log.traces[t].events) {
        if (event.timestamp.empty()) continue;
        const auto parsed = parse_timestamp_exact(event.timestamp);
        if (parsed && parsed->timezone_aware) own.emplace_back(parsed->seconds, parsed->offset_minutes);
      }
    std::sort(own.begin(), own.end());
    const std::lock_guard<std::mutex> lock(adding);
    parts.emplace(begin, std::move(own));
  });
  std::vector<Sample> samples;
  for (auto& [begin, own] : parts) {
    const auto sorted = static_cast<std::ptrdiff_t>(samples.size());
    samples.insert(samples.end(), own.begin(), own.end());
    std::inplace_merge(samples.begin(), samples.begin() + sorted, samples.end());
    own = {};
  }
  std::vector<std::pair<std::int64_t, std::int32_t>> runs;
  for (const auto& sample : samples)
    if (runs.empty() || runs.back().second != sample.second) runs.push_back(sample);
  // Times from many places at once have no one clock: keep the most common offset.
  constexpr std::size_t kMaxClockRuns = 4096;
  if (runs.size() > kMaxClockRuns) {
    std::unordered_map<std::int32_t, std::size_t> counts;
    std::int32_t common = samples.front().second;
    for (const auto& sample : samples)
      if (++counts[sample.second] > counts[common]) common = sample.second;
    runs.assign(1, {samples.front().first, common});
  }
  out << ", \"clock\": [";
  for (std::size_t i = 0; i < runs.size(); ++i) {
    if (i) out << ", ";
    out << '[';
    if (i) out << runs[i].first; else out << "null";
    out << ", " << runs[i].second << ']';
  }
  out << ']';
}

// What a client needs from the traces without loading them: their count,
// the longest case, how many cases have a timestamped event (the dotted
// chart rows) and the distinct lifecycle transitions in first-seen order.
// `untimed` is the asking thread's active_csv_untimed_rows_scope().
void write_analysis_trace_summary(std::ostream& out, const EventLog& log, const CsvUntimedRowsScope* untimed) {
  // Round NU: counted on several threads (3.1 million events: 0.25 s on one).
  struct Part {
    std::size_t max_length = 0, timestamped = 0, events = 0;
    std::vector<std::string> lifecycles;
    // Round LM-C4: the first and last instant (not the least and greatest
    // text: "+01:00" and "+02:00" times sort apart from their instants).
    double first = std::numeric_limits<double>::infinity(), last = -std::numeric_limits<double>::infinity();
    bool offsets = false;
  };
  std::map<std::size_t, Part> parts;  // by their first case
  std::mutex adding;
  detail::in_parallel_parts(log.traces.size(), kSummaryCasesPerPart, [&](std::size_t begin, std::size_t end) {
    Part part;
    std::unordered_set<std::string> seen;
    for (std::size_t t = begin; t < end; ++t) {
      const auto& trace = log.traces[t];
      part.max_length = std::max(part.max_length, trace.events.size());
      part.events += trace.events.size();
      bool timed = false;
      for (const auto& event : trace.events) {
        // A case counts when one of its timestamps parses by the server's
        // rules (parse_timestamp); the client plots what Date.parse reads and
        // hides the dotted chart when nothing parses once the cases load.
        if (!event.timestamp.empty()) {
          if (const auto instant = parse_timestamp(event.timestamp)) {
            timed = true;
            part.first = std::min(part.first, *instant);
            part.last = std::max(part.last, *instant);
          }
          part.offsets = part.offsets || has_nonzero_offset(event.timestamp);
        }
        if (!event.lifecycle.empty() &&
            effective_first_class_state(event.lifecycle_state, event.lifecycle) !=
                FirstClassAttributeState::kMissing &&
            seen.insert(event.lifecycle).second)
          part.lifecycles.push_back(event.lifecycle);
      }
      if (timed) ++part.timestamped;
    }
    const std::lock_guard<std::mutex> lock(adding);
    parts.emplace(begin, std::move(part));
  });
  Part all;
  std::unordered_set<std::string> known;
  for (auto& [begin, part] : parts) {
    all.max_length = std::max(all.max_length, part.max_length);
    all.timestamped += part.timestamped;
    all.events += part.events;
    all.first = std::min(all.first, part.first);
    all.last = std::max(all.last, part.last);
    all.offsets = all.offsets || part.offsets;
    for (auto& lifecycle : part.lifecycles)
      if (known.insert(lifecycle).second) all.lifecycles.push_back(std::move(lifecycle));
  }
  const auto& [max_length, timestamped, events, lifecycles, first, last, offsets] = all;
  out << "{\"traces\": \"on_demand\", \"trace_count\": " << log.traces.size()
      << ", \"event_count\": " << events
      << ", \"max_trace_length\": " << max_length
      << ", \"timestamped_trace_count\": " << timestamped
      << ", \"has_timestamps\": " << (timestamped > 0 ? "true" : "false")
      << ", \"has_lifecycles\": " << (lifecycles.empty() ? "false" : "true")
      << ", \"lifecycles\": [";
  for (std::size_t i = 0; i < lifecycles.size(); ++i) {
    if (i) out << ", ";
    write_json_string(out, lifecycles[i]);
  }
  out << ']';
  if (first <= last && std::isfinite(first) && std::isfinite(last)) {
    const auto milliseconds = [](double seconds) { return std::llround(seconds * 1000.0); };
    out << ", \"span_ms\": [" << milliseconds(first) << ", " << milliseconds(last) << ']';
  }
  write_trace_summary_clock(out, log, offsets);
  // Round LM-C5: the rows the CSV import left out for their time, when the
  // app's open asked to hear of them (csv_untimed_rows.hpp).
  if (untimed && (untimed->rows().missing || untimed->rows().unreadable)) {
    const auto& rows = untimed->rows();
    out << ", \"untimed_rows\": {\"missing\": " << rows.missing << ", \"unreadable\": " << rows.unreadable;
    if (rows.unreadable) {
      out << ", \"example\": ";
      write_json_string(out, rows.example);
      if (!rows.events) out << ", \"example_row\": " << rows.example_row;
    }
    // Round LM-C6: an XES log's events left out for their time, with a case
    // that had one.
    if (rows.events) {
      out << ", \"events\": true";
      if (!rows.example_case.empty()) {
        out << ", \"example_case\": ";
        write_json_string(out, rows.example_case);
      }
    }
    out << '}';
  }
  // Round LM-C84: and those that name no case or no activity.
  if (untimed && (untimed->rows().without_case || untimed->rows().without_activity))
    out << ", \"incomplete_rows\": {\"without_case\": " << untimed->rows().without_case
        << ", \"without_activity\": " << untimed->rows().without_activity << '}';
  // The server run these traces live in: GET /api/traces refuses another.
  if (!g_analysis_trace_run_id.empty()) {
    out << ", \"run_id\": ";
    write_json_string(out, g_analysis_trace_run_id);
  }
  out << '}';
}

}  // namespace

namespace {

// Round LM-C34: the compact cases are written into one string, text in runs
// between the characters JSON escapes, instead of a character at a time
// through a stream (a million events' 207 MB took 1.9 s, the app's cases
// load waiting on it after every open and filter). The bytes are those
// write_json_string and write_attribute_object write.
void append_json_string(std::string& out, std::string_view value) {
  constexpr char hex[] = "0123456789abcdef";
  out += '"';
  std::size_t run = 0;
  for (std::size_t i = 0; i < value.size(); ++i) {
    const auto c = static_cast<unsigned char>(value[i]);
    if (c >= 0x20 && c != '"' && c != '\\') continue;
    out.append(value.data() + run, i - run);
    run = i + 1;
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        out += "\\u00";
        out += hex[(c >> 4) & 0xF];
        out += hex[c & 0xF];
    }
  }
  out.append(value.data() + run, value.size() - run);
  out += '"';
}

void append_attribute_object(std::string& out, AttributeView attributes) {
  out += '{';
  for (std::size_t i = 0; i < attributes.size(); ++i) {
    validate_native_na_attribute(attributes[i], "log export JSON");
    append_json_string(out, std::string_view(attributes[i].key));
    out += ": ";
    if (attributes[i].is_null)
      out += "null";
    else
      append_json_string(out, event_attribute_lexical_value(attributes[i]));
    if (i + 1 < attributes.size()) out += ", ";
  }
  out += '}';
}

}  // namespace

namespace detail {
void append_json_text(std::string& out, std::string_view text) { append_json_string(out, text); }
void append_case_attributes(std::string& out, AttributeView attributes) { append_attribute_object(out, attributes); }
}  // namespace detail

namespace {

// Round NG: a part of the compact cases, written on a thread of its own. An
// event's attributes were an object that named its columns and said every
// value again, though most of a case's values stay from event to event
// (943,141 claims: 273 MB, most of it that). They are the place of its
// column names among the part's (`layouts`) and its values, a number n
// standing for n values that are those of the event before it.
class CompactCasesPart {
 public:
  CompactCasesPart(const EventLog& log, const DirectlyFollowsGraph& graph) : log_(log), graph_(graph) {}

  void write(std::size_t begin, std::size_t end) {
    for (std::size_t i = begin; i < end; ++i) {
      const auto& trace = log_.traces[i];
      out_ += i > begin ? ",\n" : "";
      out_ += "{\"case_id\":";
      append_json_string(out_, trace.case_id);
      if (!trace.attributes.empty()) {
        out_ += ",\"attributes\":";
        append_attribute_object(out_, trace.attributes);
      }
      out_ += ",\"events\":[";
      const Event* before = nullptr;
      for (const auto& event : trace.events) {
        if (before) out_ += ',';
        write_event(event, before);
        before = &event;
      }
      out_ += "]}";
    }
  }

  // The line that names the columns of the cases after it, where they have any.
  [[nodiscard]] std::string columns() const {
    std::string line;
    if (layouts_.empty()) return line;
    line = "{\"columns\":[";
    for (std::size_t l = 0; l < layouts_.size(); ++l) {
      line += l ? ",[" : "[";
      for (std::size_t k = 0; k < layouts_[l].keys.size(); ++k) {
        if (k) line += ',';
        append_json_string(line, layouts_[l].keys[k]);
      }
      line += ']';
    }
    return line += "]}";
  }

  [[nodiscard]] std::string& text() { return out_; }

 private:
  struct Layout {
    std::vector<std::string_view> keys;
    bool repeats_a_key = false;
  };

  void append_number(std::size_t number) {
    char digits[24];
    out_.append(digits, std::to_chars(digits, digits + sizeof digits, number).ptr);
  }

  void write_event(const Event& event, const Event* before) {
    out_ += '[';
    // Each label's id looked up once (activity_id copies the label to look it up).
    auto known = ids_.find(event.activity);
    if (known == ids_.end()) known = ids_.emplace(event.activity, *graph_.activity_id(event.activity)).first;
    append_number(known->second);
    out_ += ',';
    append_json_string(out_, event.timestamp);
    const bool resource =
        effective_first_class_state(event.resource_state, event.resource) != FirstClassAttributeState::kMissing;
    const bool lifecycle =
        effective_first_class_state(event.lifecycle_state, event.lifecycle) != FirstClassAttributeState::kMissing;
    const AttributeView attributes = event.attributes;
    if (resource || lifecycle || !attributes.empty()) {
      out_ += ',';
      if (resource) append_json_string(out_, event.resource);
      else out_ += "null";
    }
    if (lifecycle || !attributes.empty()) {
      out_ += ',';
      if (lifecycle) append_json_string(out_, event.lifecycle);
      else out_ += "null";
    }
    if (!attributes.empty()) write_attributes(attributes, before);
    out_ += ']';
  }

  void write_attributes(AttributeView attributes, const Event* before) {
    const auto last = layout_;
    layout_ = layout_of(attributes);
    out_ += ',';
    append_number(layout_);
    const AttributeView earlier = before ? AttributeView(before->attributes) : attributes;
    const bool compare = before && !earlier.empty() && last == layout_ && !layouts_[layout_].repeats_a_key;
    std::size_t same = 0;
    const auto tell_same = [&] {
      if (!same) return;
      out_ += ',';
      append_number(same);
      same = 0;
    };
    for (std::size_t k = 0; k < attributes.size(); ++k) {
      const auto& attribute = attributes[k];
      validate_native_na_attribute(attribute, "log export JSON");
      if (compare) {
        const auto& other = earlier[k];
        if (&attribute == &other ||
            (attribute.is_null == other.is_null &&
             (attribute.is_null || event_attribute_lexical_value(attribute) == event_attribute_lexical_value(other)))) {
          ++same;
          continue;
        }
      }
      tell_same();
      out_ += ',';
      if (attribute.is_null) out_ += "null";
      else append_json_string(out_, event_attribute_lexical_value(attribute));
    }
    tell_same();
  }

  std::size_t layout_of(AttributeView attributes) {
    const auto is = [&](const Layout& layout) {
      if (layout.keys.size() != attributes.size()) return false;
      for (std::size_t k = 0; k < attributes.size(); ++k)
        if (layout.keys[k] != std::string_view(attributes[k].key)) return false;
      return true;
    };
    if (layout_ < layouts_.size() && is(layouts_[layout_])) return layout_;
    Layout layout;
    std::string joined;
    for (const auto& attribute : attributes) {
      const std::string_view key(attribute.key);
      layout.repeats_a_key |= std::find(layout.keys.begin(), layout.keys.end(), key) != layout.keys.end();
      layout.keys.push_back(key);
      joined += std::to_string(key.size());
      joined += ':';
      joined += key;
    }
    const auto [at, added] = places_.try_emplace(std::move(joined), layouts_.size());
    if (added) layouts_.push_back(std::move(layout));
    return at->second;
  }

  const EventLog& log_;
  const DirectlyFollowsGraph& graph_;
  std::string out_;
  std::unordered_map<std::string_view, std::size_t> ids_;
  std::vector<Layout> layouts_;
  std::unordered_map<std::string, std::size_t> places_;
  std::size_t layout_ = 0;
};

// Cases for each thread that writes them.
constexpr std::size_t kCompactCasesPerThread = 1000;

}  // namespace

std::string analysis_traces_compact_json(const EventLog& log,
                                         const DirectlyFollowsGraph& graph) {
  std::map<std::size_t, CompactCasesPart> parts;
  std::mutex mutex;
  detail::in_parallel_parts(log.traces.size(), kCompactCasesPerThread, [&](std::size_t begin, std::size_t end) {
    if (begin == end) return;
    CompactCasesPart part(log, graph);
    part.write(begin, end);
    const std::lock_guard<std::mutex> lock(mutex);
    parts.emplace(begin, std::move(part));
  });
  std::size_t size = 4;
  for (auto& [begin, part] : parts) size += part.text().size() + 1024;
  std::string out = "[";
  out.reserve(size);
  for (auto& [begin, part] : parts) {
    out += begin ? ",\n" : "\n";
    if (const auto columns = part.columns(); !columns.empty()) {
      out += columns;
      out += ",\n";
    }
    out += part.text();
    std::string().swap(part.text());
  }
  out += "\n]";
  return out;
}

std::string analysis_traces_json(const EventLog& log,
                                 const DirectlyFollowsGraph& graph) {
  std::ostringstream out;
  write_analysis_traces(out, log, graph);
  return std::move(out).str();
}

namespace detail {
namespace {
thread_local std::size_t t_sections_beside_min_events = AnalysisJsonSectionsBeside::kDefaultMinEvents;
}  // namespace

AnalysisJsonSectionsBeside::AnalysisJsonSectionsBeside(std::size_t min_events)
    : previous_(t_sections_beside_min_events) {
  t_sections_beside_min_events = min_events;
}

AnalysisJsonSectionsBeside::~AnalysisJsonSectionsBeside() { t_sections_beside_min_events = previous_; }

namespace {
struct AttributeListsAheadOf {
  const EventLog* log;
  std::future<std::string>* text;
};
thread_local const AttributeListsAheadOf* t_attribute_lists_ahead = nullptr;
}  // namespace

std::string analysis_attribute_lists(const EventLog& log) {
  std::ostringstream out;
  write_event_attribute_stats(out, log);
  write_case_attribute_stats(out, log);
  if (!out) throw std::bad_alloc();
  return std::move(out).str();
}

struct AnalysisAttributeListsAhead::Impl {
  AttributeListsAheadOf ahead;
  const AttributeListsAheadOf* previous;
};

AnalysisAttributeListsAhead::AnalysisAttributeListsAhead(const EventLog& log, std::future<std::string>& text)
    : impl_(std::make_unique<Impl>(Impl{{&log, &text}, t_attribute_lists_ahead})) {
  t_attribute_lists_ahead = text.valid() ? &impl_->ahead : nullptr;
}

AnalysisAttributeListsAhead::~AnalysisAttributeListsAhead() { t_attribute_lists_ahead = impl_->previous; }
}  // namespace detail

namespace {

// Round ME: one section of the answer written on a thread of its own (BPIC
// 2017's applications: the answer took 0.94 s on one thread after every
// stage was done, 0.6 s of it the models' replay results and Declare's
// per-case lists). The thread takes over the writing thread's settings
// (the thread_locals above, the literal-activity flag) and the stream's
// format; the text is spliced where the section belongs. Should the stream's
// format at that point differ from the one the section began with, or the
// thread not start, the section is written there in place, as one pass
// writes it; a section's error is raised where it is spliced, as it would
// be raised there.
class AnswerSection {
 public:
  using Write = std::function<void(std::ostream&)>;

  AnswerSection(std::ostream& out, bool beside, Write write) : write_(std::move(write)) {
    begin_.capture(out);
    if (!beside) return;
    Settings settings;
    try {
      text_ = std::async(std::launch::async, [this, settings, begin = begin_] {
        const SettingsScope scope(settings);
        std::ostringstream text;
        begin.apply(text);
        write_(text);
        if (!text) throw std::bad_alloc();
        Result result;
        result.end.capture(text);
        result.text = std::move(text).str();
        return result;
      });
    } catch (...) {
      text_ = {};
    }
  }
  AnswerSection(const AnswerSection&) = delete;
  AnswerSection& operator=(const AnswerSection&) = delete;
  ~AnswerSection() {
    if (text_.valid()) text_.wait();
  }

  void splice(std::ostream& out) {
    Format now;
    now.capture(out);
    if (!text_.valid() || !(now == begin_)) {
      if (text_.valid()) text_.wait();
      write_(out);
      return;
    }
    auto result = text_.get();
    out.write(result.text.data(), static_cast<std::streamsize>(result.text.size()));
    result.end.apply(out);
  }

 private:
  struct Format {
    std::ios_base::fmtflags flags{};
    std::streamsize precision = 0, width = 0;
    char fill = ' ';
    void capture(const std::ostream& stream) {
      flags = stream.flags();
      precision = stream.precision();
      width = stream.width();
      fill = stream.fill();
    }
    void apply(std::ostream& stream) const {
      stream.flags(flags);
      stream.precision(precision);
      stream.width(width);
      stream.fill(fill);
    }
    bool operator==(const Format& other) const {
      return flags == other.flags && precision == other.precision && width == other.width && fill == other.fill;
    }
  };
  struct Settings {
    bool omit = t_omit_analysis_traces, compact = t_compact_analysis_lists,
         by_reference = t_case_results_by_reference, batch_frame = t_batch_frame_references,
         literal = literal_activity_key_flag();
    const std::map<std::vector<std::size_t>, std::size_t>* variant_positions = t_variant_positions;
    const std::vector<std::size_t>* constraint_order = t_constraint_case_order;
    const std::vector<std::size_t>* declare_order = t_declare_case_order;
  };
  // On a thread of its own the section's settings are the writing
  // thread's (a std::async thread starts with the defaults, but a pooled
  // one might not: each is set and put back).
  struct SettingsScope {
    Settings previous;
    explicit SettingsScope(const Settings& settings) {
      t_omit_analysis_traces = settings.omit;
      t_compact_analysis_lists = settings.compact;
      t_case_results_by_reference = settings.by_reference;
      t_batch_frame_references = settings.batch_frame;
      literal_activity_key_flag() = settings.literal;
      t_variant_positions = settings.variant_positions;
      t_constraint_case_order = settings.constraint_order;
      t_declare_case_order = settings.declare_order;
    }
    ~SettingsScope() {
      t_omit_analysis_traces = previous.omit;
      t_compact_analysis_lists = previous.compact;
      t_case_results_by_reference = previous.by_reference;
      t_batch_frame_references = previous.batch_frame;
      literal_activity_key_flag() = previous.literal;
      t_variant_positions = previous.variant_positions;
      t_constraint_case_order = previous.constraint_order;
      t_declare_case_order = previous.declare_order;
    }
    SettingsScope(const SettingsScope&) = delete;
    SettingsScope& operator=(const SettingsScope&) = delete;
  };
  struct Result {
    Format end;
    std::string text;
  };

  Write write_;
  Format begin_;
  std::future<Result> text_;
};

}  // namespace

void write_analysis_json(std::ostream& out,
                         std::string_view dataset,
                         const EventLog& log,
                         const DirectlyFollowsGraph& graph,
                         const ProcessTree* tree,
                         const PetriNet* net,
                         const HeuristicsNet* heuristics,
                         const std::vector<ModelConformance>* conformance,
                         const PerformanceMetrics* performance,
                         const ResourceNetwork* resources,
                         const std::vector<DurationStats>* variant_durations,
                         const std::vector<EventuallyFollowsEdge>* eventually_follows,
                         const DecisionMiningResult* decisions,
                         const ModelDecoration* petri_decoration,
                         const PerformanceSpectrum* spectrum,
                         const PetriNet* inductive_net,
                         const ModelDecoration* inductive_decoration,
                         const PetriNet* heuristic_petri,
                         const ModelDecoration* heuristic_decoration,
                         const TemporalProfile* temporal_profile,
                         const MinimumSelfDistances* minimum_self_distances,
                         const TransitionSystem* transition_system,
                         const PowlNode* powl,
                         const PetriNet* powl_petri,
                         const ModelDecoration* powl_decoration,
                         const LogSkeletonModel* log_skeleton,
                         const std::vector<LogSkeletonConformance>*
                             log_skeleton_conformance,
                         const DeclareModel* declare,
                         const std::vector<DeclareConformance>*
                             declare_conformance,
                         const FootprintsAnalysis* footprints,
                         const DfgVariantsAnalysis* dfg_variants,
                         const CorrelationVariantsAnalysis*
                             correlation_mining,
                         const BatchDiscovery* batch_discovery,
                         const DfgAlignmentLogResult* dfg_alignment,
                         const std::vector<EditDistanceAlignment>* edit_distance,
                         bool edit_anti,
                         const DfgAlignmentProjection* dfg_projection,
                         const EventLog* dfg_projected_log,
                         const EventLog* edit_projected_log,
                         const ProcessTreeAlignmentResult* process_tree_alignment,
                         const DecomposedAlignmentResult* decomposed_alignment,
                         const PetriAntiAlignmentResult* petri_anti_alignment,
                         const PetriMultiAlignmentResult* petri_multi_alignment,
                         const ProcessTree* reduced_process_tree,
                         std::size_t reduced_trace_index,
                         const std::vector<ModelEvaluation>* evaluation,
                         const EmdResult* earth_movers_distance,
                         const IntervalEventOverlapCounts*
                             interval_event_overlap_counts,
                         const CaseOverlapCounts* case_overlap_counts,
                         const ConcurrentActivityOverlapResult*
                             concurrent_activity_overlap,
                         const DecisionTablesResult* decision_tables,
                         MinimumSelfDistanceVariant minimum_self_distance_variant,
                         const std::vector<EditDistanceTypedAlignment>*
                             typed_edit_distance) {
  // Resolve and validate the optional profile before writing any document
  // bytes, so a bad manually assembled profile cannot leave partial JSON in
  // the caller's stream.
  const auto resolved_temporal_profile =
      temporal_profile != nullptr
          ? resolve_temporal_profile(*temporal_profile, graph)
          : std::vector<ResolvedTemporalProfileEntry>{};
  const auto resolved_minimum_self_distances =
      minimum_self_distances != nullptr
          ? resolve_minimum_self_distances(*minimum_self_distances, graph)
          : std::vector<ResolvedMinimumSelfDistance>{};
  if (minimum_self_distances != nullptr) {
    (void)minimum_self_distance_variant_name(minimum_self_distance_variant);
  }
  const auto resolved_transition_system =
      transition_system != nullptr
          ? resolve_transition_system(*transition_system, log, graph)
          : ResolvedTransitionSystem{};
  if (log_skeleton != nullptr) {
    validate_log_skeleton_model(*log_skeleton, graph);
  }
  if (log_skeleton_conformance != nullptr) {
    validate_log_skeleton_conformance(log, *log_skeleton_conformance, graph);
  }
  if (declare != nullptr) validate_declare_model(*declare, graph);
  if (declare_conformance != nullptr) {
    validate_declare_conformance(log, *declare_conformance, graph);
  }
  if (footprints != nullptr) {
    validate_footprints_analysis(*footprints, log, graph);
  }
  if (dfg_variants != nullptr) {
    validate_dfg_variants(*dfg_variants, graph);
  }
  if (correlation_mining != nullptr) {
    validate_correlation_mining(*correlation_mining, graph);
  }
  if (spectrum != nullptr) validate_performance_spectrum(*spectrum, graph);
  if (batch_discovery != nullptr) {
    validate_batch_discovery(*batch_discovery, log, graph);
  }
  if (evaluation != nullptr) {
    std::set<std::string> miners;
    for (const auto& result : *evaluation) {
      if (result.miner.empty()) {
        throw std::invalid_argument(
            "evaluation result requires a non-empty miner name");
      }
      if (!miners.insert(result.miner).second) {
        throw std::invalid_argument("duplicate evaluation miner: " +
                                    result.miner);
      }
      const std::size_t families =
          static_cast<std::size_t>(result.replay_fitness.has_value()) +
          static_cast<std::size_t>(result.precision.has_value()) +
          static_cast<std::size_t>(result.generalization.has_value()) +
          static_cast<std::size_t>(result.simplicity.has_value()) +
          static_cast<std::size_t>(result.composite.has_value());
      if (families != 1) {
        throw std::invalid_argument(
            "evaluation result must contain exactly one family");
      }
    }
  }
  validate_overlap_counts(log, interval_event_overlap_counts,
                          case_overlap_counts, concurrent_activity_overlap);
  // Sort an index permutation so any aligned per-variant data (durations) stays
  // matched to its variant after the most-frequent-first reordering.
  // The graph skips empty traces, but they form a variant of their own (the
  // reference's get_variants lists the empty tuple); it takes the index just
  // past the graph's variants.
  const auto& variants = graph.variants();
  const std::uint64_t empty_trace_count = static_cast<std::uint64_t>(
      std::count_if(log.traces.begin(), log.traces.end(),
                    [](const Trace& trace) { return trace.events.empty(); }));
  const std::size_t empty_variant_index = variants.size();
  const auto variant_count = [&](std::size_t idx) {
    return idx == empty_variant_index ? empty_trace_count : variants[idx].count;
  };
  std::vector<std::size_t> variant_order(variants.size() +
                                         (empty_trace_count > 0 ? 1 : 0));
  std::iota(variant_order.begin(), variant_order.end(), std::size_t{0});
  std::stable_sort(variant_order.begin(), variant_order.end(),
                   [&](std::size_t a, std::size_t b) {
                     return variant_count(a) > variant_count(b);
                   });
  // Round ME: on a big log the models' replay results and Declare's lists
  // are written on threads of their own while this one writes the rest.
  const auto min_events = detail::t_sections_beside_min_events;
  const bool beside = min_events != detail::AnalysisJsonSectionsBeside::kNever &&
                      log.event_count() >= min_events &&
                      (conformance != nullptr || declare_conformance != nullptr);
  // Asked for (CaseResultsByReference), the compact per-case lists name
  // each case's result by position among the distinct ones, and the case
  // ids are written once (round LZ).
  const bool by_reference = t_compact_analysis_lists && t_case_results_by_reference;
  const bool skeleton_by_reference = by_reference && log_skeleton_conformance != nullptr &&
                                     log_skeleton_conformance->size() == log.traces.size();
  const bool declare_by_reference = by_reference && declare_conformance != nullptr &&
                                    declare_conformance->size() == log.traces.size();
  std::optional<AnswerSection> declare_section, conformance_section, summary_section, attributes_section,
      resources_section;
  // Round MW: so are what is counted over every event and the handovers.
  const bool overview = !t_omit_analysis_overview;
  if (t_omit_analysis_traces && overview)
    summary_section.emplace(out, beside, [&log, untimed = active_csv_untimed_rows_scope()](std::ostream& text) {
      text << "  \"trace_summary\": ";
      write_analysis_trace_summary(text, log, untimed);
      text << ",\n";
    });
  // Counted while the log was mined, or here.
  auto* const attributes_ahead = detail::t_attribute_lists_ahead && detail::t_attribute_lists_ahead->log == &log &&
                                             detail::t_attribute_lists_ahead->text->valid()
                                     ? detail::t_attribute_lists_ahead->text : nullptr;
  if (overview) attributes_section.emplace(out, beside && !attributes_ahead, [&log, attributes_ahead](std::ostream& text) {
    if (attributes_ahead) {
      text << attributes_ahead->get();
      return;
    }
    write_event_attribute_stats(text, log);
    write_case_attribute_stats(text, log);
  });
  if (resources != nullptr)
    resources_section.emplace(out, beside, [resources](std::ostream& text) {
      text << ",\n  \"resources\": ";
      write_resources(text, *resources);
    });
  if (declare_conformance != nullptr)
    declare_section.emplace(out, beside, [&](std::ostream& text) {
      // Compactly, each case names the rules it breaks by their position in
      // a list of the distinct ones (CompactAnalysisLists).
      std::map<DeclareRuleKey, std::size_t> rule_positions;
      if (t_compact_analysis_lists) {
        text << ",\n  \"declare_deviation_rules\": ";
        write_declare_deviation_rules(text, *declare_conformance, graph, rule_positions);
      }
      text << ",\n  \"declare_conformance\": ";
      write_declare_conformance(text, log, *declare_conformance, graph,
                                t_compact_analysis_lists ? &rule_positions : nullptr, declare_by_reference);
    });
  if (conformance != nullptr)
    conformance_section.emplace(out, beside, [&](std::ostream& text) {
      text << ",\n  \"conformance\": ";
      // Compactly, a replayed path the "variants" list above holds is named
      // by its position there (CompactAnalysisLists).
      std::map<std::vector<std::size_t>, std::size_t> variant_positions;
      if (t_compact_analysis_lists) {
        for (std::size_t i = 0; i < variant_order.size(); ++i) {
          if (variant_order[i] == empty_variant_index) continue;
          std::vector<std::size_t> ids;
          bool named = true;
          for (const auto& activity : variants[variant_order[i]].activities) {
            const auto id = graph.activity_id(activity);
            if (!id) { named = false; break; }
            ids.push_back(*id);
          }
          if (named) variant_positions.emplace(std::move(ids), i);
        }
      }
      const auto* previous_positions = t_variant_positions;
      t_variant_positions = t_compact_analysis_lists ? &variant_positions : nullptr;
      try {
        write_conformance_models(text, *conformance, graph);
      } catch (...) {
        t_variant_positions = previous_positions;
        throw;
      }
      t_variant_positions = previous_positions;
    });
  out << "{\n";
  out << "  \"dataset\": ";
  write_json_string(out, dataset);
  out << ",\n";
  out << "  \"generator\": \"minera " << version_major << '.' << version_minor
      << '.' << version_patch << "\",\n";
  out << "  \"trace_count\": " << log.trace_count() << ",\n";
  out << "  \"event_count\": " << log.event_count() << ",\n";

  if (overview) {
    out << "  \"log_attributes\": ";
    write_attribute_object(out, log.attributes);
    // The summary without the cases also leaves out the typed, nested form of
    // the log's own attributes, which no view reads: BPIC 2012's "meta_"
    // statistics list every resource and made 7.5 MB of each discovery answer
    // (round LF). The complete answer, which the downloads ask for, keeps it.
    if (!t_omit_analysis_traces) {
      out << ",\n  \"log_attribute_details\": ";
      write_attribute_details(out, log.attributes);
    }
    out << ",\n  \"log_metadata\": ";
    write_projected_metadata(out, log.metadata);
    out << ",\n";

    if (!t_omit_analysis_traces) {
      out << "  \"traces\": ";
      write_analysis_traces(out, log, graph);
      out << ",\n";
    } else {
      // The traces are served on demand (GET /api/traces); the summary keeps
      // what a client needs to decide which log views to offer.
      summary_section->splice(out);
    }
  }

  out << "  \"activities\": ";
  write_activity_stats(out, graph);
  if (overview) {
    out << ",\n";

    out << "  \"edges\": ";
    // Round OQ: by columns too when asked for; a website of 3,500 pages has
    // half a million ways from one to the next, and its answer was 118 MB.
    const auto& edges = graph.edges();
    detail::JsonRecordList edge_list(out, lists_by_columns(), edges.size(),
                                     {"source", "target", "count"}, true);
    for (const auto& edge : edges) edge_list.row(edge.source, edge.target, edge.count);
    edge_list.finish();
    out << ",\n";

    const auto variant_activities = [&](std::ostream& to, std::size_t idx) {
      to << '[';
      if (idx != empty_variant_index) {
        const auto& activities = variants[idx].activities;
        for (std::size_t j = 0; j < activities.size(); ++j) {
          to << *graph.activity_id(activities[j])
             << (j + 1 < activities.size() ? ", " : "");
        }
      }
      to << ']';
    };
    if (lists_by_columns() && variant_durations != nullptr &&
        variant_order.size() >= detail::JsonRecordList::kColumnsFrom &&
        std::ranges::all_of(variant_order, [&](std::size_t idx) {
          return idx == empty_variant_index || idx < variant_durations->size();
        })) {
      out << "  \"variants\": ";
      detail::JsonRecordList list(out, true, variant_order.size(),
                                  {"activities", "count", "duration.count", "duration.total",
                                   "duration.mean", "duration.median", "duration.min", "duration.max"});
      const DurationStats none{};
      for (const auto idx : variant_order) {
        const auto& stats = idx == empty_variant_index ? none : (*variant_durations)[idx];
        list.row([&](std::ostream& to) { variant_activities(to, idx); }, variant_count(idx),
                 stats.count, seconds_of(stats.total), seconds_of(stats.mean), seconds_of(stats.median),
                 seconds_of(stats.min), seconds_of(stats.max));
      }
      list.finish();
    } else {
      out << "  \"variants\": [\n";
      for (std::size_t i = 0; i < variant_order.size(); ++i) {
        const auto idx = variant_order[i];
        out << "    {\"activities\": ";
        variant_activities(out, idx);
        out << ", \"count\": " << variant_count(idx);
        if (variant_durations != nullptr) {
          if (idx == empty_variant_index) {
            out << ", \"duration\": ";
            write_duration_stats(out, DurationStats{});
          } else if (idx < variant_durations->size()) {
            out << ", \"duration\": ";
            write_duration_stats(out, (*variant_durations)[idx]);
          }
        }
        out << '}' << (i + 1 < variant_order.size() ? "," : "") << '\n';
      }
      out << "  ]";
    }
    // Round LM-C258: the ways the edges were counted on, where steps have
    // starts and the app asks for them (blank_starts.hpp).
    if (const auto& paths = graph.path_variants(); !paths.empty()) {
      out << ",\n  \"path_variants\": ";
      detail::JsonRecordList list(out, lists_by_columns(), paths.size(), {"activities", "count"});
      for (const auto& path : paths)
        list.row([&](std::ostream& to) {
          to << '[';
          for (std::size_t i = 0; i < path.activities.size(); ++i) to << (i ? ", " : "") << path.activities[i];
          to << ']';
        }, path.count);
      list.finish();
    }
  }

  if (temporal_profile != nullptr) {
    out << ",\n  \"temporal_profile\": ";
    write_temporal_profile(out, resolved_temporal_profile);
  }
  if (minimum_self_distances != nullptr) {
    out << ",\n  \"minimum_self_distance_variant\": \""
        << minimum_self_distance_variant_name(minimum_self_distance_variant)
        << "\",\n  \"minimum_self_distances\": ";
    write_minimum_self_distances(out, resolved_minimum_self_distances);
  }
  if (transition_system != nullptr) {
    out << ",\n  \"transition_system\": ";
    write_transition_system(out, *transition_system, resolved_transition_system, graph);
  }

  if (attributes_section) attributes_section->splice(out);

  if (tree != nullptr) {
    out << ",\n  \"process_tree\": ";
    write_process_tree_node(out, tree->root(), *tree, graph);
  }
  if (powl != nullptr) {
    out << ",\n  \"powl\": ";
    write_powl_node(out, *powl, graph);
  }
  if (net != nullptr) {
    out << ",\n  \"petri_net\": ";
    write_petri_net(out, *net, graph);
  }
  if (net != nullptr && petri_decoration != nullptr) {
    out << ",\n  \"petri_net_decoration\": ";
    write_model_decoration(out, *petri_decoration);
  }
  if (inductive_net != nullptr) {
    out << ",\n  \"inductive_petri_net\": ";
    write_petri_net(out, *inductive_net, graph);
    if (inductive_decoration != nullptr) {
      out << ",\n  \"inductive_petri_net_decoration\": ";
      write_model_decoration(out, *inductive_decoration);
    }
  }
  if (heuristic_petri != nullptr) {
    out << ",\n  \"heuristic_petri_net\": ";
    write_petri_net(out, *heuristic_petri, graph);
    if (heuristic_decoration != nullptr) {
      out << ",\n  \"heuristic_petri_net_decoration\": ";
      write_model_decoration(out, *heuristic_decoration);
    }
  }
  if (powl_petri != nullptr) {
    out << ",\n  \"powl_petri_net\": ";
    write_petri_net(out, *powl_petri, graph);
    if (powl_decoration != nullptr) {
      out << ",\n  \"powl_petri_net_decoration\": ";
      write_model_decoration(out, *powl_decoration);
    }
  }
  if (log_skeleton != nullptr) {
    out << ",\n  \"log_skeleton\": ";
    write_log_skeleton_model(out, *log_skeleton, graph);
  }
  if (skeleton_by_reference || declare_by_reference) {
    out << ",\n  \"conformance_case_ids\": [";
    for (std::size_t i = 0; i < log.traces.size(); ++i) {
      if (i != 0) out << ", ";
      write_json_string(out, log.traces[i].case_id);
    }
    out << ']';
  }
  if (log_skeleton_conformance != nullptr) {
    out << ",\n  \"log_skeleton_conformance\": ";
    write_log_skeleton_conformance(out, log, *log_skeleton_conformance, graph, skeleton_by_reference);
  }
  if (declare != nullptr) {
    out << ",\n  \"declare\": ";
    write_declare_model(out, *declare, graph);
  }
  if (declare_section) declare_section->splice(out);
  if (footprints != nullptr) {
    out << ",\n  \"footprints\": ";
    write_footprints_analysis(out, *footprints, log, graph);
  }
  if (dfg_variants != nullptr) {
    out << ",\n  \"dfg_variants\": ";
    write_dfg_variants(out, *dfg_variants, graph);
  }
  if (correlation_mining != nullptr) {
    out << ",\n  \"correlation_mining\": ";
    write_correlation_mining(out, *correlation_mining, graph);
  }
  if (heuristics != nullptr) {
    out << ",\n  \"heuristics_net\": ";
    write_heuristics_net(out, *heuristics, graph);
  }
  if (conformance_section) conformance_section->splice(out);
  if (performance != nullptr) {
    out << ",\n  \"performance\": ";
    write_performance(out, *performance);
  }
  if (resources_section) resources_section->splice(out);
  if (eventually_follows != nullptr) {
    out << ",\n  \"eventually_follows\": ";
    detail::JsonRecordList list(out, lists_by_columns(), eventually_follows->size(),
                                {"source", "target", "count"}, true);
    for (const auto& edge : *eventually_follows) list.row(edge.source, edge.target, edge.count);
    list.finish();
  }
  if (decisions != nullptr) {
    out << ",\n  \"decisions\": ";
    write_decisions(out, *decisions);
  }
  if (spectrum != nullptr) {
    out << ",\n  \"performance_spectrum\": ";
    write_performance_spectrum(out, *spectrum);
  }
  if (batch_discovery != nullptr) {
    out << ",\n  \"batch_discovery\": ";
    write_batch_discovery(out, *batch_discovery, graph);
  }
  if (dfg_alignment != nullptr) {
    out << ",\n  \"dfg_alignment\": ";
    // The embedded shape intentionally matches the standalone writer.
    out << dfg_alignment_json(*dfg_alignment, dfg_projection, dfg_projected_log);
  }
  if (typed_edit_distance != nullptr) {
    out << ",\n  \"edit_distance\": ";
    out << typed_edit_distance_json(*typed_edit_distance, edit_anti,
                              edit_projected_log);
  } else if (edit_distance != nullptr) {
    out << ",\n  \"edit_distance\": ";
    out << edit_distance_json(*edit_distance, edit_anti, edit_projected_log);
  }
  if (process_tree_alignment != nullptr) {
    out << ",\n  \"process_tree_alignment\": ";
    write_process_tree_alignment(out, *process_tree_alignment);
  }
  if (decomposed_alignment != nullptr) {
    out << ",\n  \"decomposed_alignment\": " << decomposed_alignment_json(*decomposed_alignment);
  }
  if (petri_anti_alignment != nullptr) {
    out << ",\n  \"petri_anti_alignment\": " << petri_anti_alignment_json(*petri_anti_alignment);
  }
  if (petri_multi_alignment != nullptr) {
    out << ",\n  \"petri_multi_alignment\": " << petri_multi_alignment_json(*petri_multi_alignment);
  }
  if (reduced_process_tree != nullptr) {
    out << ",\n  \"process_tree_reduction\": "
        << process_tree_reduction_json(*reduced_process_tree, graph,
                                       reduced_trace_index);
  }
  if (evaluation != nullptr) {
    out << ",\n  \"evaluation\": {";
    for (std::size_t i = 0; i < evaluation->size(); ++i) {
      if (i != 0) out << ", ";
      write_json_string(out, (*evaluation)[i].miner);
      out << ": ";
      write_model_evaluation(out, (*evaluation)[i], &graph, false);
    }
    out << '}';
  }
  if (earth_movers_distance != nullptr) {
    out << ",\n  \"earth_movers_distance\": ";
    write_emd(out, *earth_movers_distance);
  }
  if (interval_event_overlap_counts != nullptr || case_overlap_counts != nullptr ||
      concurrent_activity_overlap != nullptr) {
    out << ",\n  \"overlap\": ";
    write_overlap(out, interval_event_overlap_counts, case_overlap_counts,
                  concurrent_activity_overlap);
  }
  if (decision_tables != nullptr) {
    out << ",\n  \"decision_tables\": "
        << serialize_decision_tables_json(*decision_tables);
  }
  out << '\n';
  out << "}\n";
}

std::string analysis_json(std::string_view dataset,
                          const EventLog& log,
                          const DirectlyFollowsGraph& graph,
                          const ProcessTree* tree,
                          const PetriNet* net,
                          const HeuristicsNet* heuristics,
                          const std::vector<ModelConformance>* conformance,
                          const PerformanceMetrics* performance,
                          const ResourceNetwork* resources,
                          const std::vector<DurationStats>* variant_durations,
                          const std::vector<EventuallyFollowsEdge>* eventually_follows,
                          const DecisionMiningResult* decisions,
                          const ModelDecoration* petri_decoration,
                          const PerformanceSpectrum* spectrum,
                          const PetriNet* inductive_net,
                          const ModelDecoration* inductive_decoration,
                          const PetriNet* heuristic_petri,
                          const ModelDecoration* heuristic_decoration,
                          const TemporalProfile* temporal_profile,
                          const MinimumSelfDistances* minimum_self_distances,
                          const TransitionSystem* transition_system,
                          const PowlNode* powl,
                          const PetriNet* powl_petri,
                          const ModelDecoration* powl_decoration,
                          const LogSkeletonModel* log_skeleton,
                          const std::vector<LogSkeletonConformance>*
                              log_skeleton_conformance,
                          const DeclareModel* declare,
                          const std::vector<DeclareConformance>*
                              declare_conformance,
                          const FootprintsAnalysis* footprints,
                          const DfgVariantsAnalysis* dfg_variants,
                          const CorrelationVariantsAnalysis*
                              correlation_mining,
                          const BatchDiscovery* batch_discovery,
                          const DfgAlignmentLogResult* dfg_alignment,
                          const std::vector<EditDistanceAlignment>* edit_distance,
                          bool edit_anti,
                          const DfgAlignmentProjection* dfg_projection,
                          const EventLog* dfg_projected_log,
                          const EventLog* edit_projected_log,
                          const ProcessTreeAlignmentResult* process_tree_alignment,
                          const DecomposedAlignmentResult* decomposed_alignment,
                          const PetriAntiAlignmentResult* petri_anti_alignment,
                          const PetriMultiAlignmentResult* petri_multi_alignment,
                          const ProcessTree* reduced_process_tree,
                          std::size_t reduced_trace_index,
                          const std::vector<ModelEvaluation>* evaluation,
                          const EmdResult* earth_movers_distance,
                          const IntervalEventOverlapCounts*
                              interval_event_overlap_counts,
                          const CaseOverlapCounts* case_overlap_counts,
                          const ConcurrentActivityOverlapResult*
                              concurrent_activity_overlap,
                          const DecisionTablesResult* decision_tables,
                          MinimumSelfDistanceVariant minimum_self_distance_variant,
                          const std::vector<EditDistanceTypedAlignment>*
                              typed_edit_distance) {
  std::ostringstream out;
  write_analysis_json(out, dataset, log, graph, tree, net, heuristics,
                      conformance, performance, resources, variant_durations,
                      eventually_follows, decisions, petri_decoration,
                      spectrum, inductive_net, inductive_decoration,
                      heuristic_petri, heuristic_decoration, temporal_profile,
                      minimum_self_distances, transition_system, powl,
                      powl_petri, powl_decoration, log_skeleton,
                      log_skeleton_conformance, declare, declare_conformance,
                      footprints, dfg_variants, correlation_mining,
                      batch_discovery, dfg_alignment, edit_distance, edit_anti,
                      dfg_projection, dfg_projected_log, edit_projected_log,
                      process_tree_alignment, decomposed_alignment,
                      petri_anti_alignment, petri_multi_alignment,
                      reduced_process_tree, reduced_trace_index, evaluation,
                      earth_movers_distance, interval_event_overlap_counts,
                      case_overlap_counts, concurrent_activity_overlap,
                      decision_tables, minimum_self_distance_variant,
                      typed_edit_distance);
  // A string stream stops writing, without throwing, when its buffer cannot
  // grow: the body would be cut short. That is running out of memory (round
  // LX: a mine at the edge of an address-space limit answered 400 "mining
  // response is not a JSON object" instead of 503 naming it).
  if (!out) throw std::bad_alloc();
  // Moving the buffer out avoids a second copy of a body that can reach
  // hundreds of megabytes.
  return std::move(out).str();
}

std::string replay_fitness_json(const ReplayFitnessResult& result,
                                const DirectlyFollowsGraph* graph) {
  std::ostringstream out;
  write_replay_fitness(out, result, graph);
  return out.str();
}

std::string precision_json(const PrecisionResult& result,
                           const DirectlyFollowsGraph* graph) {
  std::ostringstream out;
  write_precision(out, result, graph);
  return out.str();
}

std::string generalization_json(const GeneralizationResult& result) {
  std::ostringstream out;
  write_generalization(out, result);
  return out.str();
}

std::string simplicity_json(const SimplicityResult& result) {
  std::ostringstream out;
  write_simplicity(out, result);
  return out.str();
}

std::string emd_json(const EmdResult& result) {
  std::ostringstream out;
  write_emd(out, result);
  return out.str();
}

std::string model_evaluation_json(const ModelEvaluation& result,
                                  const DirectlyFollowsGraph* graph) {
  const std::size_t families =
      static_cast<std::size_t>(result.replay_fitness.has_value()) +
      static_cast<std::size_t>(result.precision.has_value()) +
      static_cast<std::size_t>(result.generalization.has_value()) +
      static_cast<std::size_t>(result.simplicity.has_value()) +
      static_cast<std::size_t>(result.composite.has_value());
  if (families != 1)
    throw std::invalid_argument(
        "evaluation result must contain exactly one family");
  std::ostringstream out;
  out.precision(std::numeric_limits<double>::max_digits10);
  write_model_evaluation(out, result, graph, true);
  return out.str();
}

std::string decisions_json(const DecisionMiningResult& decisions) {
  std::ostringstream out;
  write_decisions(out, decisions);
  return out.str();
}

std::string alignment_json(const AlignmentResult& alignment,
                           const DirectlyFollowsGraph& graph) {
  std::ostringstream out;
  write_alignments(out, alignment, graph);
  return out.str();
}

std::string alignment_json(const AlignmentResult& alignment,
                           const DirectlyFollowsGraph& graph,
                           int float_precision) {
  if (float_precision < 1 || float_precision > std::numeric_limits<double>::max_digits10)
    throw std::invalid_argument("alignment JSON precision is out of range");
  std::ostringstream out;
  out.precision(float_precision);
  write_alignments(out, alignment, graph);
  return out.str();
}

std::string batch_discovery_json(const BatchDiscovery& discovery) {
  std::string out;
  const auto number = [&](auto value) {
    if constexpr (std::is_floating_point_v<decltype(value)>)
      if (!std::isfinite(value)) { out += "null"; return; }
    char text[32];
    out.append(text, std::to_chars(text, text + sizeof text, value).ptr);
  };
  const auto string = [&](std::string_view value) {
    std::ostringstream text;
    write_json_string(text, value);
    out += text.str();
  };
  std::vector<std::string_view> cases;
  std::unordered_map<std::string_view, std::size_t> case_index;
  out += "{\"groups\":[";
  for (std::size_t i = 0; i < discovery.groups.size(); ++i) {
    const auto& group = discovery.groups[i];
    out += i ? ",{\"activity_label\":" : "{\"activity_label\":";
    string(group.activity);
    out += ",\"resource\":";
    if (group.resource_is_null) out += "null";
    else string(group.resource);
    out += ",\"event_count\":";
    number(group.event_count);
    out += ",\"batch_count\":";
    number(group.batch_count);
    out += ",\"batches\":[";
    for (std::size_t j = 0; j < group.batches.size(); ++j) {
      const auto& batch = group.batches[j];
      out += j ? ",{\"type\":" : "{\"type\":";
      string(batch_type_name(batch.type));
      out += ",\"start\":";
      number(batch.start);
      out += ",\"complete\":";
      number(batch.complete);
      out += ",\"events\":[";
      for (std::size_t k = 0; k < batch.events.size(); ++k) {
        const auto& event = batch.events[k];
        const auto [at, added] = case_index.try_emplace(event.case_id, cases.size());
        if (added) cases.push_back(event.case_id);
        if (k) out += ',';
        number(event.start);
        out += ',';
        number(event.complete);
        out += ',';
        number(at->second);
        out += ',';
        number(event.trace_index);
        out += ',';
        number(event.event_index);
      }
      out += "]}";
    }
    out += "]}";
  }
  out += "],\"cases\":[";
  for (std::size_t i = 0; i < cases.size(); ++i) {
    if (i) out += ',';
    string(cases[i]);
  }
  out += "],\"variant\":";
  string(batch_variant_name(discovery.variant));
  for (const auto& [name, value] : {std::pair{"activity_attribute", &discovery.options.activity_attribute},
                                    std::pair{"resource_attribute", &discovery.options.resource_attribute},
                                    std::pair{"timestamp_attribute", &discovery.options.timestamp_attribute},
                                    std::pair{"case_id_attribute", &discovery.options.case_id_attribute},
                                    std::pair{"start_timestamp_attribute", &discovery.options.start_timestamp_attribute},
                                    std::pair{"event_id_attribute", &discovery.options.event_id_attribute}}) {
    out += std::string(",\"") + name + "\":";
    string(*value);
  }
  out += '}';
  return out;
}

std::string alignment_reference_json(const AlignmentResult& alignment,
                                     const DirectlyFollowsGraph& graph) {
  std::ostringstream out;
  write_alignments(out, alignment, graph, true);
  return out.str();
}

std::string process_tree_alignment_json(const ProcessTreeAlignmentResult& result) {
  std::ostringstream out;
  write_process_tree_alignment(out, result);
  return out.str();
}

std::string decomposed_alignment_json(const DecomposedAlignmentResult& result) {
  std::ostringstream out;
  out << "{\"algorithm\":\"decomposed_alignment\",\"variant\":\"recompos_maximal\",\"complete\":" << (result.complete?"true":"false")
      << ",\"timed_out\":" << (result.timed_out?"true":"false") << ",\"exhausted\":" << (result.exhausted?"true":"false")
      << ",\"fitness\":";
  write_round_trip_double(out, result.fitness);
  out << ",\"best_worst_cost\":" << result.best_worst_cost << ",\"trace_count\":" << result.trace_count << ",\"total_cost\":" << result.total_cost
      << ",\"diagnostics\":{\"decompositions\":" << result.diagnostics.decompositions << ",\"components\":" << result.diagnostics.components << ",\"merges\":" << result.diagnostics.merges << ",\"cache_hits\":" << result.diagnostics.cache_hits << ",\"cache_misses\":" << result.diagnostics.cache_misses << ",\"border_disagreements\":" << result.diagnostics.border_disagreements << ",\"agreement_iterations\":" << result.diagnostics.agreement_iterations << ",\"visited_states\":" << result.diagnostics.visited_states << ",\"queued_states\":" << result.diagnostics.queued_states << ",\"traversed_arcs\":" << result.diagnostics.traversed_arcs << ",\"whole_net_fallback\":" << (result.diagnostics.whole_net_fallback?"true":"false") << ",\"note\":"; write_json_string(out,result.diagnostics.note); out << "},\"traces\":";
  write_repeated(out, result.traces.size(), ",", [&](std::ostream& out, std::size_t i) { const auto& t=result.traces[i]; out<<"{\"activities\":["; for(std::size_t j=0;j<t.activities.size();++j){if(j)out<<',';write_json_string(out,t.activities[j]);} out<<"],\"count\":"<<t.count<<",\"complete\":"<<(t.complete?"true":"false")<<",\"timed_out\":"<<(t.timed_out?"true":"false")<<",\"exhausted\":"<<(t.exhausted?"true":"false")<<",\"cost\":"<<t.cost<<",\"fitness\":"; write_round_trip_double(out,t.fitness); out<<",\"best_worst_cost\":"<<t.best_worst_cost<<",\"moves\":["; for(std::size_t j=0;j<t.alignment.size();++j){if(j)out<<',';const auto&m=t.alignment[j];out<<"{\"log\":";if(m.log)write_json_string(out,*m.log);else out<<"null";out<<",\"model\":";if(m.model)write_json_string(out,*m.model);else out<<"null";out<<",\"transition\":"<<(m.transition==static_cast<std::size_t>(-1)?-1:static_cast<long long>(m.transition))<<"}";} out<<"]}"; },
      [&](std::size_t i) { return result.traces[i].cost; });
  out << '}'; return out.str();
}

std::string petri_anti_alignment_json(const PetriAntiAlignmentResult& result) {
  std::ostringstream out; out << "{\"algorithm\":\"petri_anti_alignment\",\"variant\":\"version_discounted_a_star\",\"activities\":["; for(std::size_t i=0;i<result.activities.size();++i){if(i)out<<',';write_json_string(out,result.activities[i]);} out<<"],\"transitions\":["; for(std::size_t i=0;i<result.transitions.size();++i){if(i)out<<',';out<<result.transitions[i];} out<<"],\"cost\":"<<result.cost<<",\"objective\":"<<result.objective<<",\"precision\":"<<result.precision<<",\"diagnostics\":{\"visited_states\":"<<result.diagnostics.visited_states<<",\"queued_states\":"<<result.diagnostics.queued_states<<",\"traversed_arcs\":"<<result.diagnostics.traversed_arcs<<",\"exhausted\":"<<(result.diagnostics.exhausted?"true":"false")<<"}}"; return out.str();
}

std::string petri_multi_alignment_json(const PetriMultiAlignmentResult& result) {
  std::ostringstream out; out << "{\"algorithm\":\"petri_multi_alignment\",\"variant\":\"version_discounted_a_star\",\"activities\":["; for(std::size_t i=0;i<result.activities.size();++i){if(i)out<<',';write_json_string(out,result.activities[i]);} out<<"],\"transitions\":["; for(std::size_t i=0;i<result.transitions.size();++i){if(i)out<<',';out<<result.transitions[i];} out<<"],\"cost\":"<<result.cost<<",\"objective\":"<<result.objective<<",\"max_distance_to_log\":"<<result.max_distance_to_log<<",\"diagnostics\":{\"visited_states\":"<<result.diagnostics.visited_states<<",\"queued_states\":"<<result.diagnostics.queued_states<<",\"traversed_arcs\":"<<result.diagnostics.traversed_arcs<<",\"exhausted\":"<<(result.diagnostics.exhausted?"true":"false")<<"}}"; return out.str();
}

std::string process_tree_reduction_json(const ProcessTree& result,
                                         const DirectlyFollowsGraph& graph,
                                         std::size_t trace_index) {
  std::ostringstream out; out << "{\"algorithm\":\"process_tree_reduction\",\"variant\":\"tree_tr_based\",\"trace_index\":" << trace_index << ",\"process_tree\":"; write_process_tree_node(out,result.root(),result,graph); out << '}'; return out.str();
}

namespace {
const char* attribute_kind_name(AttributeKind kind) {
  switch (kind) {
    case AttributeKind::kString: return "string";
    case AttributeKind::kDate: return "date";
    case AttributeKind::kInt: return "int";
    case AttributeKind::kFloat: return "float";
    case AttributeKind::kBoolean: return "boolean";
    case AttributeKind::kId: return "id";
    case AttributeKind::kBytes: return "bytes";
    case AttributeKind::kNA: return "na";
  }
  throw std::invalid_argument("projected log contains an invalid attribute kind");
}

const char* attribute_container_name(AttributeContainerKind container) {
  switch (container) {
    case AttributeContainerKind::kScalar: return "scalar";
    case AttributeContainerKind::kList: return "list";
    case AttributeContainerKind::kContainer: return "container";
    case AttributeContainerKind::kTuple: return "tuple";
    case AttributeContainerKind::kSet: return "set";
    case AttributeContainerKind::kFrozenSet: return "frozenset";
  }
  throw std::invalid_argument(
      "projected log contains an invalid attribute container");
}

const char* first_class_state_name(FirstClassAttributeState state) {
  switch (state) {
    case FirstClassAttributeState::kMissing: return "missing";
    case FirstClassAttributeState::kPresent: return "present";
    case FirstClassAttributeState::kNull: return "null";
  }
  throw std::invalid_argument(
      "projected log contains an invalid first-class attribute state");
}

const char* first_class_role_name(FirstClassAttributeRole role) {
  switch (role) {
    case FirstClassAttributeRole::kNone: return "none";
    case FirstClassAttributeRole::kCaseId: return "case_id";
    case FirstClassAttributeRole::kActivity: return "activity";
    case FirstClassAttributeRole::kTimestamp: return "timestamp";
    case FirstClassAttributeRole::kResource: return "resource";
    case FirstClassAttributeRole::kLifecycle: return "lifecycle";
  }
  throw std::invalid_argument(
      "projected table contains an invalid first-class attribute role");
}

FirstClassAttributeState effective_first_class_state(
    FirstClassAttributeState state, std::string_view value) {
  return state == FirstClassAttributeState::kMissing && !value.empty()
             ? FirstClassAttributeState::kPresent
             : state;
}

void write_typed_attribute_value(std::ostream& out,
                                 const NativeAttributeValue& value) {
  if (const auto* integer = std::get_if<std::int64_t>(&value)) {
    out << *integer;
  } else if (const auto* unsigned_integer = std::get_if<std::uint64_t>(&value)) {
    out << *unsigned_integer;
  } else if (const auto* number = std::get_if<double>(&value)) {
    if (std::isfinite(*number))
      out << std::setprecision(17) << *number;
    else if (std::isnan(*number))
      write_json_string(out, "NaN");
    else
      write_json_string(out, *number < 0 ? "-INF" : "INF");
  } else if (const auto* boolean = std::get_if<bool>(&value)) {
    out << (*boolean ? "true" : "false");
  } else if (const auto* date = std::get_if<NativeDate>(&value)) {
    write_json_string(out, date->value);
  } else if (std::holds_alternative<NativeNA>(value)) {
    write_json_string(out, "NA");
  } else {
    out << "null";
  }
}

void write_attribute_details(std::ostream& out,
                             AttributeView attributes);

void write_attribute_detail(std::ostream& out,
                            const EventAttribute& attribute) {
  validate_native_na_attribute(attribute, "log export JSON");
  out << "{\"key\":";
  write_json_string(out, attribute.key);
  out << ",\"value\":";
  write_json_string(out, event_attribute_lexical_value(attribute));
  out << ",\"kind\":";
  write_json_string(out, attribute_kind_name(attribute.kind));
  out << ",\"container\":";
  write_json_string(out, attribute_container_name(attribute.container));
  out << ",\"null\":" << (attribute.is_null ? "true" : "false");
  if (!std::holds_alternative<std::monostate>(attribute.typed_value) ||
      attribute.kind == AttributeKind::kNA) {
    out << ",\"typed_value\":";
    if (attribute.kind == AttributeKind::kNA &&
        std::holds_alternative<std::monostate>(attribute.typed_value))
      write_json_string(out, "NA");
    else
      write_typed_attribute_value(out, attribute.typed_value);
  }
  if (attribute.scalar_wrapper) out << ",\"scalar_wrapper\":true";
  if (attribute.scalar_children_list) out << ",\"scalar_children_list\":true";
  if (!attribute.children.empty()) {
    out << ",\"children\":";
    write_attribute_details(out, attribute.children);
  }
  out << '}';
}

void write_attribute_details(std::ostream& out,
                             AttributeView attributes) {
  out << '[';
  for (std::size_t i = 0; i < attributes.size(); ++i) {
    if (i) out << ',';
    write_attribute_detail(out, attributes[i]);
  }
  out << ']';
}

void write_optional_attribute_detail(
    std::ostream& out, std::string_view field,
    const std::optional<EventAttribute>& attribute) {
  if (!attribute) return;
  out << ", \"" << field << "\": ";
  write_attribute_detail(out, *attribute);
}

void write_attribute_kinds(std::ostream& out,
                           AttributeView attributes) {
  out << '{';
  for (std::size_t i = 0; i < attributes.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, attributes[i].key);
    out << ':';
    write_json_string(out, attribute_kind_name(attributes[i].kind));
  }
  out << '}';
}

void write_projected_metadata(std::ostream& out,
                              const EventDataMetadata& metadata) {
  out << "{\"extensions\":[";
  for (std::size_t i = 0; i < metadata.extensions.size(); ++i) {
    if (i) out << ',';
    const auto& extension = metadata.extensions[i];
    out << "{\"name\":";
    write_json_string(out, extension.name);
    out << ",\"prefix\":";
    write_json_string(out, extension.prefix);
    out << ",\"uri\":";
    write_json_string(out, extension.uri);
    out << '}';
  }
  out << "],\"classifiers\":[";
  for (std::size_t i = 0; i < metadata.classifiers.size(); ++i) {
    if (i) out << ',';
    const auto& classifier = metadata.classifiers[i];
    out << "{\"name\":";
    write_json_string(out, classifier.name);
    out << ",\"keys\":[";
    for (std::size_t j = 0; j < classifier.keys.size(); ++j) {
      if (j) out << ',';
      write_json_string(out, classifier.keys[j]);
    }
    out << "]}";
  }
  out << "],\"trace_globals\":";
  write_attribute_object(out, metadata.trace_globals);
  out << ",\"trace_global_details\":";
  write_attribute_details(out, metadata.trace_globals);
  out << ",\"event_globals\":";
  write_attribute_object(out, metadata.event_globals);
  out << ",\"event_global_details\":";
  write_attribute_details(out, metadata.event_globals);
  out << ",\"properties\":";
  write_attribute_object(out, metadata.properties);
  out << ",\"property_details\":";
  write_attribute_details(out, metadata.properties);
  out << ",\"globals\":[";
  for (std::size_t i = 0; i < metadata.globals.size(); ++i) {
    if (i) out << ',';
    out << "{\"scope\":";
    write_json_string(out, metadata.globals[i].scope);
    out << ",\"attributes\":";
    write_attribute_details(out, metadata.globals[i].attributes);
    out << '}';
  }
  out << ']';
  out << '}';
}

void write_projected_trace(std::ostream& out, const Trace& t) {
  out << "{\"case_id\":"; write_json_string(out,t.case_id);
  out << ",\"case_id_state\":";
  write_json_string(
      out, first_class_state_name(
               effective_first_class_state(t.case_id_state, t.case_id)));
  out << ",\"case_id_source_key\":";
  write_json_string(out, t.case_id_source_key);
  write_optional_attribute_detail(out, "case_id_attribute",
                                  t.case_id_attribute);
  if(!t.attributes.empty()) {
    out<<",\"attributes\":";
    write_attribute_object(out, t.attributes);
    out<<",\"attribute_kinds\":";
    write_attribute_kinds(out, t.attributes);
    out<<",\"attribute_details\":";
    write_attribute_details(out, t.attributes);
  }
  if(!t.properties.empty()) {
    out<<",\"properties\":";
    write_attribute_object(out, t.properties);
    out<<",\"property_kinds\":";
    write_attribute_kinds(out, t.properties);
    out<<",\"property_details\":";
    write_attribute_details(out, t.properties);
  }
  out << ",\"events\":[";
  for (std::size_t j=0;j<t.events.size();++j) {
    if(j)out<<',';
    const auto& e=t.events[j];
    out<<"{\"activity\":"; write_json_string(out,e.activity);
    out << ",\"timestamp\":"; write_json_string(out,e.timestamp);
    out << ",\"resource\":"; write_json_string(out,e.resource);
    out << ",\"lifecycle\":"; write_json_string(out,e.lifecycle);
    out << ",\"input_order\":" << e.input_order;
    out << ",\"case_id_state\":";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(e.case_id_state, e.case_id)));
    out << ",\"case_id_source_key\":";
    write_json_string(out, e.case_id_source_key);
    out << ",\"activity_state\":";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(e.activity_state, e.activity)));
    out << ",\"activity_source_key\":";
    write_json_string(out, e.activity_source_key);
    write_optional_attribute_detail(out, "activity_attribute",
                                    e.activity_attribute);
    out << ",\"timestamp_state\":";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(e.timestamp_state, e.timestamp)));
    out << ",\"timestamp_source_key\":";
    write_json_string(out, e.timestamp_source_key);
    write_optional_attribute_detail(out, "timestamp_attribute",
                                    e.timestamp_attribute);
    out << ",\"resource_state\":";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(e.resource_state, e.resource)));
    out << ",\"resource_source_key\":";
    write_json_string(out, e.resource_source_key);
    write_optional_attribute_detail(out, "resource_attribute",
                                    e.resource_attribute);
    out << ",\"lifecycle_state\":";
    write_json_string(
        out, first_class_state_name(
                 effective_first_class_state(e.lifecycle_state, e.lifecycle)));
    out << ",\"lifecycle_source_key\":";
    write_json_string(out, e.lifecycle_source_key);
    write_optional_attribute_detail(out, "lifecycle_attribute",
                                    e.lifecycle_attribute);
    if(!e.attributes.empty()) {
      out<<",\"attributes\":";
      write_attribute_object(out, e.attributes);
      out<<",\"attribute_kinds\":";
      write_attribute_kinds(out, e.attributes);
      out<<",\"attribute_details\":";
      write_attribute_details(out, e.attributes);
    }
    out<<'}';
  }
  out << "]}";
}

// What stands before the log's traces.
void write_projected_log_head(std::ostream& out, const EventLog& log) {
  out << "{";
  if (!log.attributes.empty()) {
    out << "\"attributes\":";
    write_attribute_object(out, log.attributes);
    out << ",\"attribute_kinds\":";
    write_attribute_kinds(out, log.attributes);
    out << ",\"attribute_details\":";
    write_attribute_details(out, log.attributes);
    out << ',';
  }
  out << "\"metadata\":";
  write_projected_metadata(out, log.metadata);
  out << ',';
  out << "\"traces\":[";
}

void write_projected_log(std::ostream& out, const EventLog& log) {
  write_projected_log_head(out, log);
  for (std::size_t i=0;i<log.traces.size();++i) {
    if (i) out << ',';
    write_projected_trace(out, log.traces[i]);
  }
  out << "]}";
}

void write_case_relations_table_attribute(
    std::ostream& out, const EventAttribute& attribute);

void write_case_relations_table_attributes(
    std::ostream& out, AttributeView attributes) {
  out << '[';
  for (std::size_t i = 0; i < attributes.size(); ++i) {
    if (i) out << ',';
    write_case_relations_table_attribute(out, attributes[i]);
  }
  out << ']';
}

void write_case_relations_table_attribute(
    std::ostream& out, const EventAttribute& attribute) {
  validate_native_na_attribute(attribute, "case relations JSON");
  out << "{\"key\":";
  write_json_string(out, attribute.key);
  out << ",\"value\":";
  write_json_string(out, event_attribute_lexical_value(attribute));
  out << ",\"kind\":";
  write_json_string(out, attribute_kind_name(attribute.kind));
  out << ",\"container\":";
  write_json_string(out, attribute_container_name(attribute.container));
  out << ",\"null\":" << (attribute.is_null ? "true" : "false");
  if (!std::holds_alternative<std::monostate>(attribute.typed_value) ||
      attribute.kind == AttributeKind::kNA) {
    out << ",\"typed_value\":";
    if (attribute.kind == AttributeKind::kNA &&
        std::holds_alternative<std::monostate>(attribute.typed_value))
      write_json_string(out, "NA");
    else
      write_typed_attribute_value(out, attribute.typed_value);
  }
  if (attribute.scalar_wrapper) out << ",\"scalar_wrapper\":true";
  if (attribute.scalar_children_list)
    out << ",\"scalar_children_list\":true";
  if (!attribute.children.empty()) {
    out << ",\"children\":";
    write_case_relations_table_attributes(out, attribute.children);
  }
  if (attribute.first_class_role != FirstClassAttributeRole::kNone) {
    out << ",\"first_class_role\":";
    write_json_string(out, first_class_role_name(attribute.first_class_role));
    out << ",\"first_class_state\":";
    write_json_string(out, first_class_state_name(attribute.first_class_state));
    out << ",\"first_class_source_key\":";
    write_json_string(out, attribute.first_class_source_key);
  }
  out << '}';
}

void write_case_relations_table_index_label(
    std::ostream& out, const EventTableIndexLabel& label) {
  out << "{\"kind\":";
  if (const auto* scalar = std::get_if<EventAttribute>(&label.value)) {
    out << "\"scalar\",\"value\":";
    write_case_relations_table_attribute(out, *scalar);
  } else if (const auto* tuple =
                 std::get_if<std::vector<EventTableIndexLabel>>(&label.value)) {
    out << "\"tuple\",\"items\":[";
    for (std::size_t index = 0; index < tuple->size(); ++index) {
      if (index != 0) out << ',';
      write_case_relations_table_index_label(out, (*tuple)[index]);
    }
    out << ']';
  } else {
    throw std::invalid_argument(
        "case relations table contains an invalid index label");
  }
  out << '}';
}

void write_case_relations_table_metadata(std::ostream& out,
                                         const EventTable& table) {
  if (!table.dtypes.empty()) {
    out << ",\"dtypes\":[";
    for (std::size_t index = 0; index < table.dtypes.size(); ++index) {
      if (index != 0) out << ',';
      write_json_string(out, table.dtypes[index]);
    }
    out << ']';
  }
  if (table.index) {
    out << ",\"index\":{\"class\":";
    write_json_string(out, table.index->kind);
    out << ",\"dtype\":";
    write_json_string(out, table.index->dtype);
    out << ",\"names\":[";
    for (std::size_t index = 0; index < table.index->names.size(); ++index) {
      if (index != 0) out << ',';
      if (table.index->names[index])
        write_json_string(out, *table.index->names[index]);
      else
        out << "null";
    }
    out << "],\"labels\":[";
    for (std::size_t index = 0; index < table.index->labels.size(); ++index) {
      if (index != 0) out << ',';
      write_case_relations_table_index_label(out, table.index->labels[index]);
    }
    out << "]}";
  }
  if (!table.categorical_dtypes.empty()) {
    out << ",\"categorical_dtypes\":[";
    for (std::size_t column = 0; column < table.categorical_dtypes.size();
         ++column) {
      if (column != 0) out << ',';
      const auto& descriptor = table.categorical_dtypes[column];
      if (!descriptor) {
        out << "null";
        continue;
      }
      out << "{\"categories_dtype\":";
      write_json_string(out, descriptor->categories_dtype);
      out << ",\"ordered\":"
          << (descriptor->ordered ? "true" : "false")
          << ",\"categories\":[";
      for (std::size_t category = 0;
           category < descriptor->categories.size(); ++category) {
        if (category != 0) out << ',';
        write_case_relations_table_attribute(out,
                                             descriptor->categories[category]);
      }
      out << "]}";
    }
    out << ']';
  }
}

void write_case_relations_table(std::ostream& out, const EventTable& table) {
  table.validate();
  out << "{\"columns\":[";
  for (std::size_t i = 0; i < table.columns.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, table.columns[i]);
  }
  out << ']';
  write_case_relations_table_metadata(out, table);
  out << ",\"attributes\":";
  write_case_relations_table_attributes(out, table.attributes);
  out << ",\"metadata\":";
  write_projected_metadata(out, table.metadata);
  out << ",\"rows\":[";
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    if (row) out << ',';
    out << '[';
    for (std::size_t column = 0; column < table.rows[row].size(); ++column) {
      if (column) out << ',';
      if (!table.rows[row][column]) {
        out << "null";
      } else {
        write_case_relations_table_attribute(out, *table.rows[row][column]);
      }
    }
    out << ']';
  }
  out << "]}";
}

void clear_first_class_role(EventAttribute& attribute) {
  attribute.first_class_role = FirstClassAttributeRole::kNone;
  attribute.first_class_state = FirstClassAttributeState::kMissing;
  attribute.first_class_source_key.clear();
}

void retag_projection_cell(EventAttribute& attribute,
                           FirstClassAttributeRole role,
                           std::string_view source_key) {
  attribute.first_class_role = role;
  attribute.first_class_state =
      attribute.is_null ? FirstClassAttributeState::kNull
                        : FirstClassAttributeState::kPresent;
  attribute.first_class_source_key = std::string(source_key);
}

EventTable case_relations_log_projection_table(
    const EventTable& source, const CaseRelationsOptions& options) {
  source.validate();
  EventTable projected = source;

  // The merge table retains source adapter roles, including the original
  // CSV case/timestamp roles.  Those roles describe import configuration,
  // while the compatibility log must describe the selectors used by this
  // merge.  Normalize this private copy only; the public table remains a
  // faithful source/result table.
  const auto case_column = std::find(
      projected.columns.begin(), projected.columns.end(), options.case_id_key);
  const auto timestamp_column = std::find(projected.columns.begin(),
                                           projected.columns.end(),
                                           options.timestamp_key);
  std::optional<std::size_t> case_index;
  if (case_column != projected.columns.end())
    case_index = static_cast<std::size_t>(
        std::distance(projected.columns.begin(), case_column));
  std::optional<std::size_t> timestamp_index;
  if (timestamp_column != projected.columns.end())
    timestamp_index = static_cast<std::size_t>(
        std::distance(projected.columns.begin(), timestamp_column));
  if (!timestamp_index) {
    // Compatibility EventLog reconstruction needs an explicit role marker
    // for a selector that is absent from every source row. Keep this
    // synthetic column local to the projection; the public merge table
    // remains unchanged. A declared dtype vector must stay aligned with the
    // temporary schema, including nullable categorical descriptors.
    projected.columns.push_back(options.timestamp_key);
    if (!projected.dtypes.empty()) projected.dtypes.push_back("object");
    if (!projected.categorical_dtypes.empty())
      projected.categorical_dtypes.push_back(std::nullopt);
    for (auto& row : projected.rows) row.push_back(std::nullopt);
    timestamp_index = projected.columns.size() - 1;
  }

  for (auto& row : projected.rows) {
    for (std::size_t index = 0; index < row.size(); ++index) {
      auto& cell = row[index];
      if (!cell) continue;
      const auto role = std::as_const(cell)->first_class_role;
      if (role == FirstClassAttributeRole::kCaseId) {
        if (case_index && index == *case_index) {
          retag_projection_cell(*cell, FirstClassAttributeRole::kCaseId,
                                projected.columns[index]);
        } else {
          clear_first_class_role(*cell);
        }
        continue;
      }
      if (role == FirstClassAttributeRole::kTimestamp) {
        if (timestamp_index && index == *timestamp_index) {
          retag_projection_cell(*cell, FirstClassAttributeRole::kTimestamp,
                                projected.columns[index]);
        } else {
          clear_first_class_role(*cell);
        }
        continue;
      }
      if (case_index && index == *case_index) {
        retag_projection_cell(*cell, FirstClassAttributeRole::kCaseId,
                              projected.columns[index]);
      } else if (timestamp_index && index == *timestamp_index) {
        retag_projection_cell(*cell, FirstClassAttributeRole::kTimestamp,
                              projected.columns[index]);
      }
    }
  }
  return projected;
}

EventLog case_relations_compatibility_log(
    const EventTable& source, const CaseRelationsOptions& options) {
  LogConversionOptions conversion_options;
  conversion_options.case_id_key = options.case_id_key;
  const auto projection_table =
      case_relations_log_projection_table(source, options);
  auto stream = event_table_to_event_stream(projection_table,
                                            conversion_options);

  // event_table_to_event_log has a canonical timestamp fallback for legacy
  // tables.  A custom selector with a missing cell must suppress that
  // fallback for the individual record; a private missing role marker does
  // so without adding a cell to the returned table.
  for (auto& record : stream.events) {
    const auto has_timestamp_role = std::any_of(
        record.fields.cbegin(), record.fields.cend(), [](const auto& field) {
          return field.first_class_role == FirstClassAttributeRole::kTimestamp;
        });
    if (has_timestamp_role) continue;
    EventAttribute missing{options.timestamp_key, "", AttributeKind::kDate};
    missing.first_class_role = FirstClassAttributeRole::kTimestamp;
    missing.first_class_state = FirstClassAttributeState::kMissing;
    missing.first_class_source_key = options.timestamp_key;
    record.fields.push_back(std::move(missing));
  }
  return event_stream_to_event_log(stream, conversion_options);
}
}

std::string dfg_alignment_json(const DfgAlignmentLogResult& result,
                               const DfgAlignmentProjection* projection,
                               const EventLog* projected_log) {
  if (result.unique_variants > result.alignments.size())
    throw std::invalid_argument("DFG alignment unique variants exceed trace count");
  std::ostringstream out;
  out << "{\"family\": \"DFG\", \"variant\": \"CLASSIC\", \"unique_variants\": "
      << result.unique_variants << ", \"alignments\": ";
  write_repeated(out, result.alignments.size(), ",", [&](std::ostream& out, std::size_t i) {
    const auto& a = result.alignments[i];
    if (!a.computed) {
      if (projection != nullptr || projected_log != nullptr)
        throw std::invalid_argument("DFG projection requires computed alignments");
      out << "{\"computed\": false}";
      return;
    }
    if (!std::isfinite(a.cost) || a.cost < 0 ||
        !std::isfinite(a.internal_cost) || a.internal_cost < 0 ||
        !std::isfinite(a.fitness) || !std::isfinite(a.best_worst_cost) ||
        a.best_worst_cost < 0)
      throw std::invalid_argument("DFG alignment result has invalid numeric values");
    out << "{\"computed\": true, \"cost\": " << a.cost << ", \"internal_cost\": " << a.internal_cost
        << ", \"fitness\": ";
    write_round_trip_double(out, a.fitness);
    out << ", \"best_worst_cost\": "
        << a.best_worst_cost << ", \"visited_states\": " << a.visited_states
        << ", \"closed\": " << a.closed << ", \"closed_states\": " << a.closed_states
        << ", \"moves\": [";
    for (std::size_t j = 0; j < a.alignment.size(); ++j) {
      const auto& m = a.alignment[j];
      out << "{\"log\": "; write_json_string(out, m.log);
      out << ", \"model\": "; write_json_string(out, m.model); out << '}';
      if (j + 1 < a.alignment.size()) out << ',';
    }
    out << "]}";
  }, [&](std::size_t i) {
    return result.alignments[i].computed ? result.alignments[i].cost : std::numeric_limits<double>::infinity();
  });
  if (projection != nullptr) {
    out << ", \"projected_dfg\": {\"edges\": [";
    std::size_t n = 0;
    for (const auto& kv : projection->dfg) {
      if (n++) out << ',';
      out << "{\"source\": "; write_json_string(out, kv.first.first);
      out << ", \"target\": "; write_json_string(out, kv.first.second);
      out << ", \"sync\": " << kv.second.sync << ", \"model_move\": " << kv.second.mm << '}';
    }
    out << "], \"activities\": ["; n = 0;
    for (const auto& kv : projection->activities) {
      if (n++) out << ',';
      out << "{\"activity\": "; write_json_string(out, kv.first);
      out << ", \"sync\": " << kv.second.sync << ", \"model_move\": " << kv.second.mm
          << ", \"log_move\": " << kv.second.lm << '}';
    }
    out << "]}";
  }
  if (projected_log != nullptr) {
    out << ", \"projected_log\": ";
    write_projected_log(out, *projected_log);
  }
  out << '}';
  return out.str();
}

std::string dfg_playout_json(const DfgPlayoutResult& result) {
  const char* variant = result.variant == DfgPlayoutVariant::kPerformance
                            ? "PERFORMANCE"
                            : "CLASSIC";
  std::ostringstream out;
  out << "{\"family\":\"DFG_PLAYOUT\",\"variant\":";
  write_json_string(out, variant);
  out << ",\"return_variants\":true,\"complete\":"
      << (result.complete ? "true" : "false")
      << ",\"interrupted\":"
      << (result.interrupted ? "true" : "false")
      << ",\"completed_traces\":" << result.completed_traces
      << ",\"truncated_traces\":" << result.truncated_traces
      << ",\"variants\":[";
  std::size_t index = 0;
  for (const auto& [activities, occurrences] : result.counts) {
    if (index++ != 0) out << ',';
    out << "{\"activities\":[";
    for (std::size_t i = 0; i < activities.size(); ++i) {
      if (i != 0) out << ',';
      write_json_string(out, activities[i]);
    }
    out << "],\"occurrences\":" << occurrences << '}';
  }
  out << "]}";
  return out.str();
}

std::string edit_distance_json(const std::vector<EditDistanceAlignment>& result,
                               bool anti_alignment,
                               const EventLog* projected_log) {
  std::ostringstream out;
  std::size_t source_events = 0, target_events = 0;
  out << "{\"family\": \"EDIT_DISTANCE\", \"variant\": \"EDIT_DISTANCE\", \"anti\": "
      << (anti_alignment ? "true" : "false") << ", \"source_count\": " << result.size()
      << ", \"alignments\": [";
  for (std::size_t i = 0; i < result.size(); ++i) {
    const auto& a = result[i]; source_events += a.source_variant.size(); target_events += a.target_variant.size();
    if (i) out << ',';
    out << "{\"source_variant\": [";
    for (std::size_t j=0;j<a.source_variant.size();++j){if(j)out<<',';write_json_string(out,a.source_variant[j]);}
    out << "], \"target_variant\": [";
    for (std::size_t j=0;j<a.target_variant.size();++j){if(j)out<<',';write_json_string(out,a.target_variant[j]);}
    out << "], \"target_index\": " << a.target_index << ", \"cost\": " << a.cost
        << ", \"fitness\": ";
    write_round_trip_double(out, a.fitness);
    out << ", \"best_worst_cost\": " << a.best_worst_cost
        << ", \"bwc\": " << a.bwc << ", \"denominator\": " << a.denominator << ", \"moves\": [";
    for (std::size_t j=0;j<a.alignment.size();++j) { const auto& m=a.alignment[j]; if(j)out<<','; out<<"{\"type\": ";
      const char* type = m.type==EditDistanceMoveType::kSynchronous?"sync":(m.type==EditDistanceMoveType::kLog?"log":"model"); write_json_string(out,type);
      out << ", \"log\": ";
      if (m.type == EditDistanceMoveType::kModel) write_json_string(out, ">>");
      else write_json_string(out, m.log);
      out << ", \"model\": ";
      if (m.type == EditDistanceMoveType::kLog) write_json_string(out, ">>");
      else write_json_string(out, m.model);
      out << '}'; }
    out << "]}";
  }
  out << "], \"source_event_count\": " << source_events
      << ", \"target_event_count\": " << target_events;
  if (projected_log) { out << ", \"projected_log\": "; write_projected_log(out,*projected_log); }
  out << '}'; return out.str();
}

namespace {

void write_edit_distance_double(std::ostream& out, double value) {
  if (std::isnan(value)) {
    out << "{\"kind\":\"float\",\"value\":\"nan\"}";
  } else if (std::isinf(value)) {
    out << "{\"kind\":\"float\",\"value\":\""
        << (value < 0 ? "-inf" : "inf") << "\"}";
  } else {
    const auto flags = out.flags();
    const auto precision = out.precision();
    out << std::setprecision(std::numeric_limits<double>::max_digits10)
        << std::showpoint << value;
    out.flags(flags);
    out.precision(precision);
  }
}

void write_edit_distance_typed_activity(std::ostream& out,
                                        const EventAttribute& attribute);

void write_edit_distance_typed_items(
    std::ostream& out, std::string_view kind,
    const std::vector<EventAttribute>& children, bool sort_values) {
  std::vector<std::string> items;
  items.reserve(children.size());
  for (const auto& child : children) {
    std::ostringstream item;
    write_edit_distance_typed_activity(item, child);
    items.push_back(item.str());
  }
  if (sort_values) std::sort(items.begin(), items.end());
  out << "{\"kind\":";
  write_json_string(out, kind);
  out << ",\"items\":[";
  for (std::size_t i = 0; i < items.size(); ++i) {
    if (i) out << ',';
    out << items[i];
  }
  out << "]}";
}

void write_edit_distance_typed_activity(std::ostream& out,
                                        const EventAttribute& attribute) {
  validate_native_na_attribute(attribute, "edit-distance JSON");
  if (is_native_na_attribute(attribute)) {
    out << "{\"kind\":\"na\"}";
    return;
  }
  if (attribute.is_null ||
      attribute.first_class_state == FirstClassAttributeState::kNull) {
    out << "null";
    return;
  }

  if (attribute.kind == AttributeKind::kBytes) {
    const auto bytes = decode_bytes_attribute(attribute);
    const auto canonical = make_bytes_attribute("", bytes);
    out << "{\"kind\":\"bytes\",\"hex\":";
    write_json_string(out, canonical.value);
    out << '}';
    return;
  }

  if (attribute.container != AttributeContainerKind::kScalar ||
      !attribute.children.empty() || attribute.scalar_wrapper ||
      attribute.scalar_children_list) {
    switch (attribute.container) {
      case AttributeContainerKind::kList:
        write_edit_distance_typed_items(out, "list", attribute.children, false);
        return;
      case AttributeContainerKind::kTuple:
        write_edit_distance_typed_items(out, "tuple", attribute.children, false);
        return;
      case AttributeContainerKind::kSet:
        write_edit_distance_typed_items(out, "set", attribute.children, true);
        return;
      case AttributeContainerKind::kFrozenSet:
        write_edit_distance_typed_items(out, "frozenset", attribute.children, true);
        return;
      case AttributeContainerKind::kContainer:
        out << "{\"kind\":\"mapping\",\"entries\":[";
        for (std::size_t i = 0; i < attribute.children.size(); ++i) {
          if (i) out << ',';
          out << '[';
          write_json_string(out, attribute.children[i].key);
          out << ',';
          write_edit_distance_typed_activity(out, attribute.children[i]);
          out << ']';
        }
        out << "]}";
        return;
      case AttributeContainerKind::kScalar:
        if (attribute.scalar_children_list) {
          write_edit_distance_typed_items(out, "list", attribute.children, false);
        } else if (!attribute.children.empty()) {
          out << "{\"kind\":\"scalar_wrapper\",\"value\":";
          EventAttribute scalar = attribute;
          scalar.children.clear();
          scalar.scalar_wrapper = false;
          scalar.scalar_children_list = false;
          write_edit_distance_typed_activity(out, scalar);
          out << ",\"children\":";
          write_edit_distance_typed_items(out, "list", attribute.children, false);
          out << '}';
        } else {
          // An empty wrapper still carries its scalar value; it falls through
          // to the scalar representation below.
        }
        if (attribute.scalar_children_list) return;
        if (!attribute.children.empty()) return;
        break;
    }
  }

  if (const auto* integer = std::get_if<std::int64_t>(&attribute.typed_value)) {
    out << *integer;
    return;
  }
  if (const auto* unsigned_integer =
          std::get_if<std::uint64_t>(&attribute.typed_value)) {
    out << *unsigned_integer;
    return;
  }
  if (const auto* number = std::get_if<double>(&attribute.typed_value)) {
    write_edit_distance_double(out, *number);
    return;
  }
  if (const auto* boolean = std::get_if<bool>(&attribute.typed_value)) {
    out << (*boolean ? "true" : "false");
    return;
  }
  if (const auto* date = std::get_if<NativeDate>(&attribute.typed_value)) {
    write_json_string(out, date->value);
    return;
  }

  const auto lexical = event_attribute_lexical_value(attribute);
  switch (attribute.kind) {
    case AttributeKind::kInt: {
      std::int64_t signed_value = 0;
      const auto signed_result = std::from_chars(
          lexical.data(), lexical.data() + lexical.size(), signed_value);
      if (signed_result.ec == std::errc{} &&
          signed_result.ptr == lexical.data() + lexical.size()) {
        out << signed_value;
        return;
      }
      if (!lexical.empty() && lexical.front() != '-') {
        std::uint64_t unsigned_value = 0;
        const auto unsigned_result = std::from_chars(
            lexical.data(), lexical.data() + lexical.size(), unsigned_value);
        if (unsigned_result.ec == std::errc{} &&
            unsigned_result.ptr == lexical.data() + lexical.size()) {
          out << unsigned_value;
          return;
        }
      }
      throw std::invalid_argument("edit-distance JSON: invalid integer activity");
    }
    case AttributeKind::kFloat: {
      std::istringstream input{std::string(lexical)};
      input.imbue(std::locale::classic());
      double value = 0.0;
      input >> value;
      input >> std::ws;
      if (!input || !input.eof())
        throw std::invalid_argument("edit-distance JSON: invalid float activity");
      write_edit_distance_double(out, value);
      return;
    }
    case AttributeKind::kBoolean:
      if (lexical == "true" || lexical == "True" || lexical == "1") out << "true";
      else if (lexical == "false" || lexical == "False" || lexical == "0") out << "false";
      else throw std::invalid_argument("edit-distance JSON: invalid boolean activity");
      return;
    case AttributeKind::kNA:
      out << "{\"kind\":\"na\"}";
      return;
    case AttributeKind::kString:
    case AttributeKind::kDate:
    case AttributeKind::kId:
      write_json_string(out, lexical);
      return;
    case AttributeKind::kBytes:
      break;
  }
  throw std::invalid_argument("edit-distance JSON: invalid typed activity kind");
}

void write_edit_distance_optional_activity(
    std::ostream& out, const std::optional<EventAttribute>& activity) {
  if (!activity) {
    write_json_string(out, ">>");
    return;
  }
  write_edit_distance_typed_activity(out, *activity);
}

}  // namespace

std::string typed_edit_distance_json(
    const std::vector<EditDistanceTypedAlignment>& result,
    bool anti_alignment, const EventLog* projected_log) {
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  std::size_t source_events = 0;
  std::size_t target_events = 0;
  out << "{\"family\": \"EDIT_DISTANCE\", \"variant\": \"EDIT_DISTANCE\", \"anti\": "
      << (anti_alignment ? "true" : "false")
      << ", \"source_count\": " << result.size() << ", \"alignments\": [";
  for (std::size_t i = 0; i < result.size(); ++i) {
    const auto& alignment = result[i];
    source_events += alignment.source_variant.size();
    target_events += alignment.target_variant.size();
    if (i) out << ',';
    out << "{\"source_variant\":[";
    for (std::size_t j = 0; j < alignment.source_variant.size(); ++j) {
      if (j) out << ',';
      write_edit_distance_typed_activity(out, alignment.source_variant[j]);
    }
    out << "],\"target_variant\":[";
    for (std::size_t j = 0; j < alignment.target_variant.size(); ++j) {
      if (j) out << ',';
      write_edit_distance_typed_activity(out, alignment.target_variant[j]);
    }
    out << "],\"target_index\":" << alignment.target_index
        << ",\"cost\":" << alignment.cost << ",\"fitness\":";
    write_edit_distance_double(out, alignment.fitness);
    out << ",\"best_worst_cost\":" << alignment.best_worst_cost
        << ",\"bwc\":" << alignment.bwc
        << ",\"denominator\":" << alignment.denominator
        << ",\"moves\":[";
    for (std::size_t j = 0; j < alignment.alignment.size(); ++j) {
      const auto& move = alignment.alignment[j];
      if (j) out << ',';
      out << "{\"type\":";
      const char* type = "sync";
      switch (move.type) {
        case EditDistanceMoveType::kSynchronous: type = "sync"; break;
        case EditDistanceMoveType::kLog: type = "log"; break;
        case EditDistanceMoveType::kModel: type = "model"; break;
      }
      write_json_string(out, type);
      out << ",\"log\":";
      write_edit_distance_optional_activity(out, move.log_activity);
      out << ",\"model\":";
      write_edit_distance_optional_activity(out, move.model_activity);
      out << '}';
    }
    out << "]}";
  }
  out << "],\"source_event_count\":" << source_events
      << ",\"target_event_count\":" << target_events;
  if (projected_log) {
    out << ",\"projected_log\":";
    write_projected_log(out, *projected_log);
  }
  out << '}';
  return out.str();
}

std::string imported_model_json(const ModelConformance& model,
                                const DirectlyFollowsGraph& graph) {
  std::ostringstream out;
  out << "{\"activities\": ";
  write_activity_stats(out, graph);
  out << ", \"model\": ";
  write_model_conformance(out, model, graph);
  out << '}';
  return out.str();
}

std::string petri_usage_comparison_json(const PetriUsageComparison& result) {
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  out << "{\"family\":\"PETRI_USAGE_COMPARISON\",\"places\":[";
  for (std::size_t i = 0; i < result.places.size(); ++i) {
    if (i) out << ',';
    const auto& r = result.places[i];
    out << "{\"id\":" << r.id << ",\"log1_occurrences\":"
        << r.log1_occurrences << ",\"log2_occurrences\":"
        << r.log2_occurrences << ",\"total_occurrences\":"
        << r.total_occurrences << ",\"direction\":" << r.direction
        << ",\"label\":";
    write_json_string(out, r.label);
    out << ",\"color\":";
    write_json_string(out, r.color);
    out << '}';
  }
  out << "],\"transitions\":[";
  for (std::size_t i = 0; i < result.transitions.size(); ++i) {
    if (i) out << ',';
    const auto& r = result.transitions[i];
    out << "{\"id\":" << r.id << ",\"log1_occurrences\":"
        << r.log1_occurrences << ",\"log2_occurrences\":"
        << r.log2_occurrences << ",\"total_occurrences\":"
        << r.total_occurrences << ",\"direction\":" << r.direction
        << ",\"label\":";
    write_json_string(out, r.label);
    out << ",\"color\":";
    write_json_string(out, r.color);
    out << '}';
  }
  out << "],\"arcs\":[";
  for (std::size_t i = 0; i < result.arcs.size(); ++i) {
    if (i) out << ',';
    const auto& r = result.arcs[i];
    const char* kind = "input";
    switch (r.kind) {
      case PetriArcUsageKind::kInput: kind = "input"; break;
      case PetriArcUsageKind::kOutput: kind = "output"; break;
      case PetriArcUsageKind::kReset: kind = "reset"; break;
      case PetriArcUsageKind::kInhibitor: kind = "inhibitor"; break;
    }
    out << "{\"id\":" << r.id << ",\"transition\":" << r.transition
        << ",\"place\":" << r.place << ",\"kind\":";
    write_json_string(out, kind);
    out << ",\"input\":"
        << (r.input ? "true" : "false") << ",\"log1_occurrences\":"
        << r.log1_occurrences << ",\"log2_occurrences\":"
        << r.log2_occurrences << ",\"total_occurrences\":"
        << r.total_occurrences << ",\"direction\":" << r.direction
        << ",\"label\":";
    write_json_string(out, r.label);
    out << ",\"color\":";
    write_json_string(out, r.color);
    out << '}';
  }
  out << "]}";
  return out.str();
}

std::string petri_net_reduction_json(const PetriNetReductionResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"PETRI_NET_REDUCTION\",\"variant\":\"complete\""
      << ",\"changed\":" << (result.changed ? "true" : "false")
      << ",\"place_count\":" << result.net.place_count()
      << ",\"transition_count\":" << result.net.transitions().size()
      << ",\"source\":" << result.net.source()
      << ",\"sink\":" << result.net.sink()
      << ",\"initial_marking\":[";
  for (std::size_t i = 0; i < result.markings.initial.size(); ++i) {
    if (i) out << ',';
    out << result.markings.initial[i];
  }
  out << "],\"final_marking\":[";
  for (std::size_t i = 0; i < result.markings.final.size(); ++i) {
    if (i) out << ',';
    out << result.markings.final[i];
  }
  out << "],\"old_to_new_place\":[";
  for (std::size_t i = 0; i < result.old_to_new_place.size(); ++i) {
    if (i) out << ',';
    if (result.old_to_new_place[i] == kRemovedPlace) out << "null";
    else out << result.old_to_new_place[i];
  }
  out << "],\"pnml\":";
  if (result.markings.initial.empty() && result.markings.final.empty()) {
    write_json_string(out, to_pnml(result.net, "reduced net"));
  } else {
    write_json_string(out, to_pnml(result.net, result.markings.initial,
                                   result.markings.final, "reduced net"));
  }
  out << '}';
  return out.str();
}

std::string process_tree_json(const ProcessTree& tree) {
  std::ostringstream out;
  out << "{\"family\":\"PROCESS_TREE\",\"activities\":[";
  for (std::size_t i = 0; i < tree.activities().size(); ++i) {
    if (i) out << ',';
    write_json_string(out, tree.activities()[i]);
  }
  out << "],\"root\":";
  // An empty graph keeps the writer's fallback IDs local to this tree.
  write_process_tree_node(out, tree.root(), tree, DirectlyFollowsGraph{});
  out << '}';
  return out.str();
}

std::string pnml_document_json(const PnmlDocument& document) {
  std::ostringstream out;
  out << "{\"family\":\"PNML_DOCUMENT\",\"variant\":\"pnml\""
      << ",\"place_count\":" << document.net.place_count()
      << ",\"transition_count\":" << document.net.transitions().size()
      << ",\"source\":" << document.net.source()
      << ",\"sink\":" << document.net.sink()
      << ",\"initial_marking\":[";
  for (std::size_t i = 0; i < document.initial_marking.size(); ++i) {
    if (i) out << ',';
    out << document.initial_marking[i];
  }
  out << "],\"final_marking\":[";
  for (std::size_t i = 0; i < document.final_marking.size(); ++i) {
    if (i) out << ',';
    out << document.final_marking[i];
  }
  out << ']';
  const auto names = [&](const char* key, const std::vector<std::string>& values) {
    if (values.empty()) return;
    out << ",\"" << key << "\":[";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ',';
      write_json_string(out, values[i]);
    }
    out << ']';
  };
  const auto keys = [&](const char* key, const std::vector<bool>& values) {
    if (values.empty()) return;
    out << ",\"" << key << "\":[";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) out << ',';
      out << (values[i] ? "true" : "false");
    }
    out << ']';
  };
  names("place_ids", document.place_ids);
  names("transition_ids", document.transition_ids);
  keys("initial_marking_keys", document.initial_marking_keys);
  keys("final_marking_keys", document.final_marking_keys);
  out << ",\"transitions\":[";
  for (std::size_t i = 0; i < document.net.transitions().size(); ++i) {
    if (i) out << ',';
    const auto& transition = document.net.transitions()[i];
    out << "{\"activity\":";
    if (transition.activity) {
      write_json_string(out, document.net.activities()[*transition.activity]);
    } else {
      out << "null";
    }
    const auto places = [&](const char* name,
                            const std::vector<std::size_t>& values) {
      out << ",\"" << name << "\":[";
      for (std::size_t j = 0; j < values.size(); ++j) {
        if (j) out << ',';
        out << values[j];
      }
      out << ']';
    };
    places("inputs", transition.inputs);
    places("outputs", transition.outputs);
    places("reset_inputs", transition.reset_inputs);
    places("inhibitor_inputs", transition.inhibitor_inputs);
    const auto weights = [&](const char* name,const std::vector<PetriArcWeight>& values) {
      if (values.empty()) return;
      out << ",\"" << name << "\":[";
      for (std::size_t j = 0; j < values.size(); ++j) {
        if (j) out << ',';
        out << (values[j].negative && values[j].magnitude ? "-" : "") << values[j].magnitude;
      }
      out << ']';
    };
    weights("input_weights",transition.input_weights);
    weights("output_weights",transition.output_weights);
    out << '}';
  }
  out << "],\"stochastic_map\":";
  if (document.stochastic_map)
    out << serialize_stochastic_map_json(*document.stochastic_map);
  else
    out << "null";
  out << '}';
  return out.str();
}

namespace {

void write_playout_visited_json(std::ostream& out, const PetriNet& net,
                                const PlayoutVisitedResult& result,
                                std::string_view variant) {
  out << "{\"family\":\"PETRI_PLAYOUT_VISITED\",\"variant\":";
  write_json_string(out, variant);
  out << ",\"truncated\":" << (result.truncated ? "true" : "false")
      << ",\"trace_limit_reached\":"
      << (result.trace_limit_reached ? "true" : "false")
      << ",\"state_limit_reached\":"
      << (result.state_limit_reached ? "true" : "false")
      << ",\"transition_labels\":[";
  // Each transition's label (null when silent) once, by transition index:
  // a visited transition element carries only its index.
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    if (t) out << ',';
    const auto& activity = net.transitions()[t].activity;
    if (activity && *activity < net.activities().size())
      write_json_string(out, net.activities()[*activity]);
    else
      out << "null";
  }
  out << "],\"traces\":[";
  for (std::size_t i = 0; i < result.traces.size(); ++i) {
    if (i) out << ',';
    out << '[';
    const auto& trace = result.traces[i];
    for (std::size_t j = 0; j < trace.size(); ++j) {
      if (j) out << ',';
      const auto& element = trace[j];
      if (element.kind == PlayoutVisitedElementKind::MARKING) {
        out << "{\"kind\":\"marking\",\"marking\":[";
        for (std::size_t p = 0; p < element.marking.size(); ++p) {
          if (p) out << ',';
          out << element.marking[p];
        }
        out << "]}";
      } else {
        out << "{\"kind\":\"transition\",\"transition\":"
            << element.transition_index << '}';
      }
    }
    out << ']';
  }
  out << "]}";
}

// Sized first, so the document occupies one buffer of exactly its size.
std::string serialize_playout_visited_json_variant(
    const PetriNet& net, const PlayoutVisitedResult& result,
    std::string_view variant) {
  const auto write = [&](std::ostream& out) {
    write_playout_visited_json(out, net, result, variant);
  };
  return detail::sized_output(write, detail::output_size(write));
}

}  // namespace

std::size_t stochastic_playout_visited_json_bytes(
    const PetriNet& net, const PlayoutVisitedResult& result) {
  return detail::output_size([&](std::ostream& out) {
    write_playout_visited_json(out, net, result, "STOCHASTIC_PLAYOUT");
  });
}

std::string serialize_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result) {
  return serialize_playout_visited_json_variant(net, result, "BASIC_PLAYOUT");
}

std::string serialize_stochastic_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result) {
  return serialize_playout_visited_json_variant(net, result,
                                                "STOCHASTIC_PLAYOUT");
}

std::string serialize_extensive_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result) {
  return serialize_playout_visited_json_variant(net, result,
                                                "EXTENSIVE_PLAYOUT");
}

std::string serialize_stochastic_petri_json(
    const StochasticPetriResult& result) {
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  out << "{\"family\":\"STOCHASTIC_PETRI\",\"variant\":\"TANGIBLE_CTMC\",\"exhausted\":"
      << (result.exhausted ? "true" : "false") << ",\"diagnostic\":";
  write_json_string(out, result.diagnostic);
  out << ",\"initial_state\":";
  if (result.initial_state)
    out << *result.initial_state;
  else
    out << "null";
  out << ",\"initial_probabilities\":[";
  for (std::size_t index = 0; index < result.initial_probabilities.size();
       ++index) {
    if (index) out << ',';
    write_finite_or_null(out, result.initial_probabilities[index]);
  }
  out << ']';
  out << ",\"states\":[";
  for (std::size_t i = 0; i < result.states.size(); ++i) {
    if (i) out << ',';
    out << "[";
    for (std::size_t p = 0; p < result.states[i].marking.size(); ++p) {
      if (p) out << ',';
      out << result.states[i].marking[p];
    }
    out << "]";
  }
  out << "],\"edges\":[";
  for (std::size_t i = 0; i < result.edges.size(); ++i) {
    if (i) out << ',';
    const auto& edge = result.edges[i];
    out << "{\"source\":" << edge.source << ",\"target\":"
        << edge.target << ",\"transition\":" << edge.transition
        << ",\"rate\":" << edge.rate << '}';
  }
  out << "],\"generator\":[";
  for (std::size_t i = 0; i < result.generator.size(); ++i) {
    if (i) out << ',';
    out << '[';
    for (std::size_t j = 0; j < result.generator[i].size(); ++j) {
      if (j) out << ',';
      out << result.generator[i][j];
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

std::string serialize_stochastic_petri_distribution_json(
    const StochasticPetriDistributionResult& result) {
  const auto variant = [&]() -> std::string_view {
    switch (result.variant) {
      case StochasticPetriAnalysisVariant::kTransient:
        return "TRANSIENT";
      case StochasticPetriAnalysisVariant::kSteadyState:
        return "STEADY_STATE";
      case StochasticPetriAnalysisVariant::kReachability:
        return "REACHABILITY";
    }
    return "UNKNOWN";
  }();
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  out << "{\"family\":\"STOCHASTIC_PETRI_DISTRIBUTION\",\"variant\":\""
      << variant << "\",\"computed\":" << (result.computed ? "true" : "false")
      << ",\"unique\":" << (result.unique ? "true" : "false")
      << ",\"time_seconds\":";
  write_finite_or_null(out, result.time_seconds);
  out << ",\"diagnostic\":";
  write_json_string(out, result.diagnostic);
  out << ",\"initial_state\":";
  if (result.initial_state)
    out << *result.initial_state;
  else
    out << "null";
  out << ",\"probabilities\":[";
  for (std::size_t index = 0; index < result.probabilities.size(); ++index) {
    if (index) out << ',';
    write_finite_or_null(out, result.probabilities[index]);
  }
  out << "]}";
  return out.str();
}

std::string serialize_process_tree_playout_json(
    const ProcessTreePlayoutResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"PROCESS_TREE_PLAYOUT\",\"variant\":\"EXTENSIVE\",\"return_set_strings\":true,\"truncated\":"
      << (result.truncated ? "true" : "false") << ",\"traces\":[";
  for (std::size_t i = 0; i < result.trace_strings.size(); ++i) {
    if (i) out << ',';
    out << '[';
    for (std::size_t j = 0; j < result.trace_strings[i].size(); ++j) {
      if (j) out << ',';
      write_json_string(out, result.trace_strings[i][j]);
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

std::string concept_drift_json(const ConceptDriftResult& result) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  const std::string_view variant =
      result.variant == ConceptDriftVariant::kBose ? "bose" : "unknown";
  out << "{\"family\":\"CONCEPT_DRIFT\",\"variant\":";
  write_json_string(out, variant);
  out << ",\"activity_attribute\":";
  write_json_string(out, result.activity_attribute);
  out << ",\"timestamp_attribute\":";
  write_json_string(out, result.timestamp_attribute);
  out << ",\"case_id_attribute\":";
  write_json_string(out, result.case_id_attribute);
  out << ",\"activities\":[";
  for (std::size_t i = 0; i < result.activities.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, result.activities[i]);
  }
  out << "],\"feature_vectors\":[";
  for (std::size_t i = 0; i < result.feature_vectors.size(); ++i) {
    if (i) out << ',';
    out << '[';
    for (std::size_t j = 0; j < result.feature_vectors[i].size(); ++j) {
      if (j) out << ',';
      out << result.feature_vectors[i][j];
    }
    out << ']';
  }
  out << "],\"sublogs\":[";
  for (std::size_t i = 0; i < result.sublog_ranges.size(); ++i) {
    if (i) out << ',';
    out << "{\"trace_count\":" << result.sublog_ranges[i].trace_count()
        << ",\"event_count\":" << result.sublog_ranges[i].event_count << '}';
  }
  out << "],\"returned_sublogs\":[";
  for (std::size_t i = 0; i < result.returned_sublog_ranges.size(); ++i) {
    if (i) out << ',';
    out << "{\"trace_count\":" << result.returned_sublog_ranges[i].trace_count()
        << ",\"event_count\":" << result.returned_sublog_ranges[i].event_count
        << '}';
  }
  out << "],\"cumulative_sublogs\":[";
  for (std::size_t i = 0; i < result.cumulative_sublog_ranges.size(); ++i) {
    if (i) out << ',';
    out << "{\"trace_count\":" << result.cumulative_sublog_ranges[i].trace_count()
        << ",\"event_count\":" << result.cumulative_sublog_ranges[i].event_count << '}';
  }
  out << "],\"sublog_start_timestamps\":[";
  for (std::size_t i = 0; i < result.sublog_start_timestamps.size(); ++i) {
    if (i) out << ',';
    out << result.sublog_start_timestamps[i];
  }
  out << "],\"change_points\":[";
  for (std::size_t i = 0; i < result.change_points.size(); ++i) {
    if (i) out << ',';
    out << "{\"sublog_index\":" << result.change_points[i].sublog_index
        << ",\"p_value\":" << result.change_points[i].p_value << '}';
  }
  out << "],\"change_timestamps\":[";
  for (std::size_t i = 0; i < result.change_timestamps.size(); ++i) {
    if (i) out << ',';
    out << result.change_timestamps[i];
  }
  out << "]}";
  return out.str();
}

std::string log_to_target_json(const LogToTargetResult& result) {
  const auto variant_name = [&]() -> std::string_view {
    switch (result.variant) {
      case LogToTargetVariant::NEXT_ACTIVITY: return "next_activity";
      case LogToTargetVariant::NEXT_TIME: return "next_time";
      case LogToTargetVariant::REMAINING_TIME: return "remaining_time";
    }
    throw std::invalid_argument("log-to-target result has an unknown variant");
  };
  std::ostringstream out;
  // Full precision (round CU: the stream's six digits rounded remaining
  // times past 11 days and every fractional second).
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  out << "{\"family\":\"LOG_TO_TARGET\",\"variant\":";
  write_json_string(out, variant_name());
  out << ",\"trace_count\":" << result.trace_count
      << ",\"target_width\":" << result.target_width
      << ",\"padded\":" << (result.padded ? "true" : "false")
      << ",\"classes\":[";
  for (std::size_t i = 0; i < result.classes.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, result.classes[i]);
  }
  out << "],\"rows\":[";
  for (std::size_t i = 0; i < result.rows.size(); ++i) {
    if (i) out << ',';
    out << '[';
    for (std::size_t j = 0; j < result.rows[i].size(); ++j) {
      if (j) out << ',';
      out << '[';
      for (std::size_t k = 0; k < result.rows[i][j].size(); ++k) {
        if (k) out << ',';
        out << result.rows[i][j][k];
      }
      out << ']';
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

std::string log_to_features_json(const LogToFeaturesResult& result) {
  const auto variant_name = [&]() -> std::string_view {
    switch (result.variant) {
      case LogToFeaturesVariant::EVENT_BASED: return "event_based";
      case LogToFeaturesVariant::TRACE_BASED: return "trace_based";
      case LogToFeaturesVariant::TEMPORAL: return "temporal";
    }
    throw std::invalid_argument("log_to_features: unknown result variant");
  };
  std::set<std::string> unique_features;
  for (const auto& name : result.feature_names)
    if (result.variant == LogToFeaturesVariant::TEMPORAL &&
        (name.empty() || !unique_features.insert(name).second))
      throw std::invalid_argument("log_to_features: invalid result feature schema");
  const auto valid_row = [&](const auto& row) {
    return row.size() == result.feature_names.size();
  };
  if (result.variant == LogToFeaturesVariant::EVENT_BASED) {
    if (!result.trace_rows.empty() || !result.temporal_rows.empty())
      throw std::invalid_argument("log_to_features: mixed result row families");
    for (const auto& trace : result.event_rows)
      for (const auto& row : trace)
        if (!valid_row(row))
          throw std::invalid_argument("log_to_features: invalid event result row");
  } else if (result.variant == LogToFeaturesVariant::TRACE_BASED) {
    // Rows as plain numbers (numbers_only) are written as the same
    // trace_rows (round LV).
    const auto row_count = result.trace_rows.empty() ? result.trace_numbers.size() : result.trace_rows.size();
    if (!result.event_rows.empty() || !result.temporal_rows.empty() ||
        (!result.trace_rows.empty() && !result.trace_numbers.empty()) ||
        (!result.case_ids.empty() && result.case_ids.size() != row_count))
      throw std::invalid_argument("log_to_features: inconsistent trace result");
    for (const auto& row : result.trace_numbers)
      if (!valid_row(row)) throw std::invalid_argument("log_to_features: invalid trace result row");
    for (const auto& row : result.trace_rows) {
      if (!valid_row(row))
        throw std::invalid_argument("log_to_features: invalid trace result row");
      for (std::size_t i = 0; i < row.size(); ++i)
        if (std::holds_alternative<EventAttribute>(row[i]) &&
            (i != 0 || result.feature_names[i] != "@@case_id_column"))
          throw std::invalid_argument("log_to_features: typed cell outside identifier column");
    }
  } else if (result.variant == LogToFeaturesVariant::TEMPORAL) {
    if (!result.event_rows.empty() || !result.trace_rows.empty() ||
        !result.case_ids.empty())
      throw std::invalid_argument("log_to_features: mixed temporal result");
    for (const auto& row : result.temporal_rows) {
      if (!std::isfinite(row.timestamp) || !valid_row(row.values))
        throw std::invalid_argument("log_to_features: invalid temporal result row");
      if (row.timestamp_ns) {
        const auto& exact = *row.timestamp_ns;
        const auto first = !exact.empty() && exact.front() == '-' ? std::size_t{1} : std::size_t{0};
        if (first == exact.size() ||
            (exact[first] == '0' && (first != 0 || exact.size() != 1)) ||
            !std::all_of(exact.begin() + first, exact.end(), [](char digit) { return digit >= '0' && digit <= '9'; }))
          throw std::invalid_argument("log_to_features: invalid exact temporal timestamp");
      }
      for (std::size_t i = 0; i < row.values.size(); ++i)
        if (const auto* value = std::get_if<std::string>(&row.values[i]); value &&
            (!value->empty() || result.feature_names[i] != "total_number_of_reworked_activities"))
          throw std::invalid_argument("log_to_features: invalid temporal string cell");
    }
  }
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  // As `out << value` at 17 digits (printf's %.17g) writes it, without the
  // stream's per-number formatting: a whole number below 1e15 is its
  // digits, any other number std::to_chars' %.17g (round LV: Road Traffic
  // Fines' 12.7 million cells took 4 s).
  const auto write_number = [&](double value) {
    if (std::isnan(value)) write_json_string(out, "NaN");
    else if (std::isinf(value)) write_json_string(out, value < 0 ? "-Infinity" : "Infinity");
    else {
      char buffer[40];
      std::to_chars_result written;
      if (value == std::trunc(value) && std::fabs(value) < 1e15 && !(value == 0.0 && std::signbit(value)))
        written = std::to_chars(buffer, buffer + sizeof buffer, static_cast<std::int64_t>(value));
      else
        written = std::to_chars(buffer, buffer + sizeof buffer, value, std::chars_format::general,
                                std::numeric_limits<double>::max_digits10);
      out.write(buffer, written.ptr - buffer);
    }
  };
  const auto safe_integer_text = [](std::string_view canonical) {
    const auto magnitude = canonical.front() == '-' ? canonical.substr(1) : canonical;
    constexpr std::string_view limit = "9007199254740991";
    return magnitude.size() < limit.size() ||
        (magnitude.size() == limit.size() && magnitude <= limit);
  };
  const auto normalize_identifier_detail = [&](auto&& self, EventAttribute& attribute) -> void {
    if (!attribute.is_null && attribute.container == AttributeContainerKind::kScalar &&
        attribute.kind != AttributeKind::kBytes &&
        (std::holds_alternative<std::int64_t>(attribute.typed_value) ||
         std::holds_alternative<std::uint64_t>(attribute.typed_value) ||
         (attribute.kind == AttributeKind::kInt &&
          std::holds_alternative<std::monostate>(attribute.typed_value)))) {
      const auto canonical = root_cause_attribute_category(attribute);
      if (!safe_integer_text(canonical)) {
        attribute.kind = AttributeKind::kInt;
        attribute.value = canonical;
        attribute.typed_value = std::monostate{};
      }
    }
    for (auto& child : attribute.children) self(self, child);
  };
  const auto write_identifier = [&](const EventAttribute& attribute) {
    if (is_native_na_attribute(attribute)) {
      validate_native_na_attribute(attribute, "log_to_features");
      write_attribute_detail(out, attribute);
      return;
    }
    if (attribute.is_null) { out << "null"; return; }
    if (attribute.container != AttributeContainerKind::kScalar ||
        attribute.kind == AttributeKind::kBytes || !attribute.children.empty()) {
      auto exact = attribute;
      normalize_identifier_detail(normalize_identifier_detail, exact);
      write_attribute_detail(out, exact);
      return;
    }
    const auto write_integer = [&] {
      const auto canonical = root_cause_attribute_category(attribute);
      if (safe_integer_text(canonical)) {
        out << canonical;
      } else {
        auto exact = attribute;
        exact.kind = AttributeKind::kInt;
        exact.value = canonical;
        exact.typed_value = std::monostate{};
        write_attribute_detail(out, exact);
      }
    };
    if (std::holds_alternative<std::int64_t>(attribute.typed_value)) {
      write_integer();
      return;
    }
    if (const auto* value = std::get_if<std::uint64_t>(&attribute.typed_value)) {
      const auto canonical = std::to_string(*value);
      if (safe_integer_text(canonical)) {
        out << canonical;
      } else {
        auto exact = attribute;
        exact.kind = AttributeKind::kInt;
        exact.value = canonical;
        exact.typed_value = std::monostate{};
        write_attribute_detail(out, exact);
      }
      return;
    }
    if (const auto* value = std::get_if<double>(&attribute.typed_value)) {
      write_number(*value);
      return;
    }
    if (const auto* value = std::get_if<bool>(&attribute.typed_value)) {
      out << (*value ? "true" : "false");
      return;
    }
    if (const auto* value = std::get_if<NativeDate>(&attribute.typed_value)) {
      write_json_string(out, value->value);
      return;
    }
    switch (attribute.kind) {
      case AttributeKind::kInt: {
        write_integer();
        return;
      }
      case AttributeKind::kFloat: {
        write_number(native_attribute_number(attribute));
        return;
      }
      case AttributeKind::kBoolean:
        if (attribute.value == "true" || attribute.value == "1") out << "true";
        else if (attribute.value == "false" || attribute.value == "0") out << "false";
        else throw std::invalid_argument("log_to_features: invalid boolean identifier");
        return;
      case AttributeKind::kString:
      case AttributeKind::kDate:
      case AttributeKind::kId:
        write_json_string(out, attribute.value);
        return;
      case AttributeKind::kBytes: break;
    }
    throw std::invalid_argument("log_to_features: invalid identifier attribute kind");
  };
  out << "{\"family\":\"LOG_TO_FEATURES\",\"variant\":";
  write_json_string(out, variant_name());
  out << ",\"feature_names\":[";
  for (std::size_t i = 0; i < result.feature_names.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, result.feature_names[i]);
  }
  out << "]";
  if (!result.case_ids.empty()) {
    out << ",\"case_ids\":[";
    for (std::size_t i = 0; i < result.case_ids.size(); ++i) {
      if (i) out << ',';
      write_json_string(out, result.case_ids[i]);
    }
    out << ']';
  }
  if (result.variant == LogToFeaturesVariant::EVENT_BASED) {
    out << ",\"event_rows\":[";
    for (std::size_t i = 0; i < result.event_rows.size(); ++i) {
      if (i) out << ',';
      out << '[';
      for (std::size_t j = 0; j < result.event_rows[i].size(); ++j) {
        if (j) out << ',';
        out << '[';
        for (std::size_t k = 0; k < result.event_rows[i][j].size(); ++k) {
          if (k) out << ',';
          write_number(result.event_rows[i][j][k]);
        }
        out << ']';
      }
      out << ']';
    }
    out << ']';
  } else if (result.variant == LogToFeaturesVariant::TRACE_BASED) {
    out << ",\"trace_rows\":[";
    for (std::size_t i = 0; i < result.trace_rows.size(); ++i) {
      if (i) out << ',';
      out << '[';
      for (std::size_t j = 0; j < result.trace_rows[i].size(); ++j) {
        if (j) out << ',';
        if (const auto* value = std::get_if<double>(&result.trace_rows[i][j]))
          write_number(*value);
        else
          write_identifier(std::get<EventAttribute>(result.trace_rows[i][j]));
      }
      out << ']';
    }
    for (std::size_t i = 0; i < result.trace_numbers.size(); ++i) {
      if (i) out << ',';
      out << '[';
      for (std::size_t j = 0; j < result.trace_numbers[i].size(); ++j) {
        if (j) out << ',';
        write_number(result.trace_numbers[i][j]);
      }
      out << ']';
    }
    out << ']';
  } else {
    out << ",\"temporal_rows\":[";
    for (std::size_t i = 0; i < result.temporal_rows.size(); ++i) {
      if (i) out << ',';
      const auto& row = result.temporal_rows[i];
      out << "{\"timestamp\":" << row.timestamp;
      if (row.timestamp_ns) {
        out << ",\"timestamp_ns\":";
        write_json_string(out, *row.timestamp_ns);
      }
      out << ",\"values\":[";
      for (std::size_t j = 0; j < row.values.size(); ++j) {
        if (j) out << ',';
        if (const auto* value = std::get_if<double>(&row.values[j])) write_number(*value);
        else write_json_string(out, std::get<std::string>(row.values[j]));
      }
      out << "]}";
    }
    out << ']';
  }
  out << '}';
  return out.str();
}

std::string label_splitting_json(const LabelSplittingResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"LABEL_SPLITTING\",\"variant\":\"contextual\",\"log\":";
  write_projected_log(out, result.log);
  out << '}';
  return out.str();
}

namespace {
void write_trie_node_json(std::ostream& out, const TrieNode& node) {
  out << "{\"label\":";
  write_json_string(out, node.label);
  out << ",\"depth\":" << node.depth << ",\"final\":"
      << (node.final ? "true" : "false") << ",\"children\":[";
  for (std::size_t i = 0; i < node.children.size(); ++i) {
    if (i) out << ',';
    write_trie_node_json(out, node.children[i]);
  }
  out << "]}";
}
}  // namespace

std::string trie_json(const TrieModel& result) {
  std::ostringstream out;
  out << "{\"family\":\"LOG_TO_TRIE\",\"input_traces\":"
      << result.input_traces << ",\"distinct_variants\":"
      << result.distinct_variants << ",\"node_count\":" << result.node_count
      << ",\"truncated\":" << (result.truncated ? "true" : "false")
      << ",\"root\":";
  write_trie_node_json(out, result.root);
  out << '}';
  return out.str();
}

namespace {
void write_interval_tree_intervals(std::ostream& out,
                                   const std::vector<OpenPathInterval>& result) {
  for (std::size_t i = 0; i < result.size(); ++i) {
    if (i) out << ',';
    const auto& interval = result[i];
    out << "{\"start\":" << interval.start << ",\"end\":"
        << interval.end << ",\"case_id\":";
    write_json_string(out, interval.case_id);
    out << ",\"source_activity\":";
    write_json_string(out, interval.source_activity);
    out << ",\"target_activity\":";
    write_json_string(out, interval.target_activity);
    out << ",\"trace_index\":" << interval.trace_index
        << ",\"source_event_index\":" << interval.source_event_index
        << ",\"target_event_index\":" << interval.target_event_index
        << '}';
  }
}

void write_index_array(std::ostream& out, const std::vector<std::size_t>& values) {
  out << '[';
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (i) out << ',';
    out << values[i];
  }
  out << ']';
}
}  // namespace

std::string interval_tree_json(const std::vector<OpenPathInterval>& result) {
  const auto query_result = query_open_path_intervals(result);
  return interval_tree_json(query_result);
}

std::string interval_tree_json(const IntervalTreeQueryResult& result) {
  std::ostringstream out;
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  out << "{\"family\":\"LOG_TO_INTERVAL_TREE\",\"interval_count\":"
      << result.interval_count << ",\"intervals\":[";
  write_interval_tree_intervals(out, result.intervals);
  out << ']';
  if (result.point) {
    out << ",\"point_query\":" << *result.point
        << ",\"point_matches\":";
    write_index_array(out, result.point_matches);
  }
  if (result.range) {
    out << ",\"range_query\":[" << result.range->first << ','
        << result.range->second << "],\"range_matches\":";
    write_index_array(out, result.range_matches);
  }
  out << '}';
  return out.str();
}

std::string case_relations_json(const EventLog& result,
                                CaseRelationsVariant variant) {
  if (variant != CaseRelationsVariant::kPandas)
    throw std::invalid_argument("case relations result has an unknown variant");
  std::ostringstream out;
  out << "{\"family\":\"MERGE_CASE_RELATIONS\",\"variant\":\"pandas\",\"log\":";
  write_projected_log(out, result);
  out << '}';
  return out.str();
}

std::string case_relations_json(const EventTable& result,
                                const CaseRelationsOptions& options) {
  if (options.variant != CaseRelationsVariant::kPandas)
    throw std::invalid_argument("case relations result has an unknown variant");

  std::optional<EventLog> projected_log;
  std::string projection_error;
  try {
    projected_log = case_relations_compatibility_log(result, options);
  } catch (const std::exception& error) {
    projection_error = error.what();
  }

  std::ostringstream out;
  out << "{\"family\":\"MERGE_CASE_RELATIONS\",\"variant\":\"pandas\"";
  if (projected_log) {
    out << ",\"log\":";
    write_projected_log(out, *projected_log);
  } else {
    out << ",\"log\":null,\"log_projection_error\":";
    write_json_string(out, projection_error);
  }
  out << ",\"table\":";
  write_case_relations_table(out, result);
  out << '}';
  return out.str();
}

EventLog case_relations_projected_log(const EventTable& result,
                                     const CaseRelationsOptions& options) {
  return case_relations_compatibility_log(result, options);
}

namespace {
void write_random_tree_node_json(std::ostream& out,
                                 const ProcessTreeNode& node,
                                 const ProcessTree& tree) {
  out << "{\"operator\":";
  write_json_string(out, operator_name(node.op));
  if (node.op == ProcessTreeOperator::kActivity) {
    out << ",\"activity\":";
    write_json_string(out, tree.activities().at(node.activity));
  }
  out << ",\"children\":[";
  for (std::size_t i = 0; i < node.children.size(); ++i) {
    if (i) out << ',';
    write_random_tree_node_json(out, node.children[i], tree);
  }
  out << "]}";
}
}  // namespace

std::string random_tree_json(const ProcessTree& result) {
  return random_tree_json(result, RandomTreeVariant::kBasic);
}

std::string random_tree_json(const ProcessTree& result,
                             RandomTreeVariant variant) {
  return random_tree_json(std::vector<ProcessTree>{result}, variant);
}

std::string random_tree_json(const std::vector<ProcessTree>& results,
                             RandomTreeVariant variant,
                             const std::vector<std::string>& activities) {
  std::ostringstream out;
  const auto variant_name = variant == RandomTreeVariant::kBasic
                                ? "BASIC"
                                : "PTANDLOGGENERATOR";
  const auto* shared_activities = &activities;
  if (shared_activities->empty() && !results.empty())
    shared_activities = &results.front().activities();
  for (const auto& result : results) {
    if (result.activities() != *shared_activities)
      throw std::invalid_argument(
          "random tree: all generated models must share activities");
  }
  out << "{\"family\":\"RANDOM_TREE\",\"variant\":\""
      << variant_name << "\",\"activities\":[";
  for (std::size_t i = 0; i < shared_activities->size(); ++i) {
    if (i) out << ',';
    write_json_string(out, (*shared_activities)[i]);
  }
  if (results.size() == 1) {
    out << "],\"tree\":";
    write_random_tree_node_json(out, results.front().root(), results.front());
  } else {
    out << "],\"trees\":[";
    for (std::size_t i = 0; i < results.size(); ++i) {
      if (i) out << ',';
      write_random_tree_node_json(out, results[i].root(), results[i]);
    }
    out << ']';
  }
  out << '}';
  return out.str();
}

std::string ilp_miner_json(const ILPMinerResult& result) {
  const auto& net = result.net;
  if (result.markings.initial.size() != net.place_count() ||
      result.markings.final.size() != net.place_count() ||
      result.diagnostics.lp_solved > result.diagnostics.visited_nodes ||
      result.diagnostics.branch_and_bound_nodes > result.diagnostics.visited_nodes)
    throw std::invalid_argument("ILP miner result is inconsistent");
  for (const auto& transition : net.transitions())
    for (const auto place : transition.inputs)
      if (place >= net.place_count())
        throw std::invalid_argument("ILP miner transition input is invalid");
  for (const auto& transition : net.transitions())
    for (const auto place : transition.outputs)
      if (place >= net.place_count())
        throw std::invalid_argument("ILP miner transition output is invalid");
  std::ostringstream out;
  out << "{\"family\":\"ILP\",\"net\":{\"place_count\":"
      << net.place_count() << ",\"source\":" << net.source()
      << ",\"sink\":" << net.sink() << ",\"activities\":[";
  for (std::size_t i = 0; i < net.activities().size(); ++i) {
    if (i) out << ',';
    write_json_string(out, net.activities()[i]);
  }
  out << "],\"transitions\":[";
  for (std::size_t i = 0; i < net.transitions().size(); ++i) {
    if (i) out << ',';
    const auto& transition = net.transitions()[i];
    out << "{\"activity\":";
    if (transition.silent()) out << "null";
    else out << *transition.activity;
    out << ",\"inputs\":[";
    for (std::size_t j = 0; j < transition.inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.inputs[j];
    }
    out << "],\"outputs\":[";
    for (std::size_t j = 0; j < transition.outputs.size(); ++j) {
      if (j) out << ',';
      out << transition.outputs[j];
    }
    out << "],\"reset_inputs\":[";
    for (std::size_t j = 0; j < transition.reset_inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.reset_inputs[j];
    }
    out << "],\"inhibitor_inputs\":[";
    for (std::size_t j = 0; j < transition.inhibitor_inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.inhibitor_inputs[j];
    }
    out << "]}";
  }
  out << "]},\"markings\":{\"initial\":[";
  for (std::size_t i = 0; i < result.markings.initial.size(); ++i) {
    if (i) out << ',';
    out << result.markings.initial[i];
  }
  out << "],\"final\":[";
  for (std::size_t i = 0; i < result.markings.final.size(); ++i) {
    if (i) out << ',';
    out << result.markings.final[i];
  }
  const auto& d = result.diagnostics;
  out << "]},\"diagnostics\":{\"computed\":"
      << (d.computed ? "true" : "false") << ",\"exhausted\":"
      << (d.exhausted ? "true" : "false") << ",\"visited_nodes\":"
      << d.visited_nodes << ",\"lp_solved\":" << d.lp_solved
      << ",\"branch_and_bound_nodes\":" << d.branch_and_bound_nodes
      << ",\"message\":";
  write_json_string(out, d.message);
  out << "}}";
  return out.str();
}

std::string genetic_miner_json(const GeneticMinerResult& result) {
  const auto& net = result.net;
  const auto activity_count = result.matrix.activities.size();
  if (result.matrix.input_map.size() != activity_count ||
      result.matrix.output_map.size() != activity_count ||
      result.markings.initial.size() != net.place_count() ||
      result.markings.final.size() != net.place_count() ||
      result.diagnostics.activity_count != activity_count ||
      !std::isfinite(result.diagnostics.best_fitness) ||
      result.diagnostics.best_fitness < 0.0 ||
      result.diagnostics.best_fitness > 1.0)
    throw std::invalid_argument("genetic miner result is inconsistent");
  std::set<std::string> activities;
  for (const auto& activity : result.matrix.activities)
    if (!activities.insert(activity).second)
      throw std::invalid_argument("genetic miner activities are invalid");
  const auto validate_map = [&](const GeneticMatrixMap& map) {
    for (const auto& groups : map)
      for (const auto& group : groups)
        for (const auto member : group)
          if (member >= activity_count)
            throw std::invalid_argument("genetic miner matrix member is invalid");
  };
  validate_map(result.matrix.input_map);
  validate_map(result.matrix.output_map);
  std::ostringstream out;
  const auto write_matrix_map = [&](const GeneticMatrixMap& map) {
    out << '[';
    for (std::size_t activity = 0; activity < map.size(); ++activity) {
      if (activity) out << ',';
      out << '[';
      for (std::size_t group = 0; group < map[activity].size(); ++group) {
        if (group) out << ',';
        out << '[';
        for (std::size_t member = 0; member < map[activity][group].size();
             ++member) {
          if (member) out << ',';
          out << map[activity][group][member];
        }
        out << ']';
      }
      out << ']';
    }
    out << ']';
  };
  out << "{\"family\":\"GENETIC\",\"matrix\":{\"activities\":[";
  for (std::size_t i = 0; i < result.matrix.activities.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, result.matrix.activities[i]);
  }
  out << "],\"input_map\":";
  write_matrix_map(result.matrix.input_map);
  out << ",\"output_map\":";
  write_matrix_map(result.matrix.output_map);
  out << "},\"net\":{\"place_count\":" << net.place_count()
      << ",\"source\":" << net.source()
      << ",\"sink\":" << net.sink() << ",\"activities\":[";
  for (std::size_t i = 0; i < net.activities().size(); ++i) {
    if (i) out << ',';
    write_json_string(out, net.activities()[i]);
  }
  out << "],\"transitions\":[";
  for (std::size_t i = 0; i < net.transitions().size(); ++i) {
    if (i) out << ',';
    const auto& transition = net.transitions()[i];
    out << "{\"activity\":";
    if (transition.silent()) out << "null";
    else out << *transition.activity;
    out << ",\"inputs\":[";
    for (std::size_t j = 0; j < transition.inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.inputs[j];
    }
    out << "],\"outputs\":[";
    for (std::size_t j = 0; j < transition.outputs.size(); ++j) {
      if (j) out << ',';
      out << transition.outputs[j];
    }
    out << "],\"reset_inputs\":[";
    for (std::size_t j = 0; j < transition.reset_inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.reset_inputs[j];
    }
    out << "],\"inhibitor_inputs\":[";
    for (std::size_t j = 0; j < transition.inhibitor_inputs.size(); ++j) {
      if (j) out << ',';
      out << transition.inhibitor_inputs[j];
    }
    out << "]}";
  }
  out << "]},\"markings\":{\"initial\":[";
  for (std::size_t i = 0; i < result.markings.initial.size(); ++i) {
    if (i) out << ',';
    out << result.markings.initial[i];
  }
  out << "],\"final\":[";
  for (std::size_t i = 0; i < result.markings.final.size(); ++i) {
    if (i) out << ',';
    out << result.markings.final[i];
  }
  const auto& d = result.diagnostics;
  out << "]},\"diagnostics\":{\"computed\":"
      << (d.computed ? "true" : "false") << ",\"exhausted\":"
      << (d.exhausted ? "true" : "false")
      << ",\"generations_completed\":" << d.generations_completed
      << ",\"candidates_evaluated\":" << d.candidates_evaluated
      << ",\"population_size\":" << d.population_size
      << ",\"activity_count\":" << d.activity_count
      << ",\"best_fitness\":" << std::setprecision(17)
      << d.best_fitness << ",\"seed\":" << d.seed << ",\"message\":";
  write_json_string(out, d.message);
  out << "}}";
  return out.str();
}

// {"ids": of the cases, "paths": the place of each one's path}
template <class Id, class Path>
void write_released_cases(std::ostream& out, std::size_t cases, const Id& id, const Path& path) {
  out << "{\"ids\":[";
  for (std::size_t i = 0; i < cases; ++i) {
    if (i) out << ',';
    write_json_string(out, id(i));
  }
  out << "],\"paths\":[";
  for (std::size_t i = 0; i < cases; ++i) {
    if (i) out << ',';
    out << path(i);
  }
  out << "]}";
}

std::string trace_variant_query_json(const TraceVariantQueryResult& result) {
  const auto variant_name = [&]() -> std::string_view {
    switch (result.diagnostics.variant) {
      case TraceVariantQueryVariant::kLaplace: return "laplace";
      case TraceVariantQueryVariant::kSacofa: return "sacofa";
    }
    throw std::invalid_argument("trace variant query result has invalid variant");
  }();
  if (!std::isfinite(result.diagnostics.epsilon) ||
      result.diagnostics.epsilon <= 0.0 ||
      result.diagnostics.retained_variant_count != result.frequencies.size() ||
      result.diagnostics.released_trace_count != result.log.trace_count() + result.cases.size())
    throw std::invalid_argument("trace variant query result is inconsistent");
  std::uint64_t released = 0;
  for (const auto& [prefix, count] : result.frequencies) {
    if (count > std::numeric_limits<std::uint64_t>::max() - released)
      throw std::invalid_argument("trace variant query frequency total overflows");
    released += count;
    for (const auto& activity : prefix)
      if (activity.empty())
        throw std::invalid_argument("trace variant query contains an empty activity");
  }
  if (!result.diagnostics.output_truncated &&
      released != result.diagnostics.released_trace_count)
    throw std::invalid_argument("trace variant query frequencies do not match the log");
  std::ostringstream out;
  out << "{\"family\":\"TRACE_VARIANT_QUERY\",\"variant\":";
  write_json_string(out, variant_name);
  out << ",\"epsilon\":" << result.diagnostics.epsilon
      << ",\"k\":" << result.diagnostics.max_prefix_length
      << ",\"p\":" << result.diagnostics.prune_threshold
      << ",\"seed\":" << result.diagnostics.seed
      << ",\"secure_random\":"
      << (result.diagnostics.secure_random ? "true" : "false")
      << ",\"frequencies\":[";
  std::size_t index = 0;
  for (const auto& [prefix, count] : result.frequencies) {
    if (index++) out << ',';
    out << "{\"activities\":[";
    for (std::size_t i = 0; i < prefix.size(); ++i) {
      if (i) out << ',';
      write_json_string(out, prefix[i]);
    }
    out << "],\"count\":" << count << '}';
  }
  const auto& d = result.diagnostics;
  out << "],\"diagnostics\":{\"candidate_count\":"
      << d.candidate_count << ",\"selected_violation_count\":"
      << d.selected_violation_count << ",\"retained_variant_count\":"
      << d.retained_variant_count << ",\"released_trace_count\":"
      << d.released_trace_count << ",\"output_truncated\":"
      << (d.output_truncated ? "true" : "false")
      << ",\"secure_random\":"
      << (d.secure_random ? "true" : "false") << ",\"message\":";
  write_json_string(out, d.message);
  if (!result.cases.empty()) {
    out << "},\"cases\":";
    write_released_cases(out, result.cases.size(), [&](std::size_t i) -> std::string_view { return result.cases[i].case_id; },
                         [&](std::size_t i) { return result.cases[i].path; });
    out << '}';
    return out.str();
  }
  out << "},\"log\":";
  write_projected_log(out, result.log);
  out << '}';
  return out.str();
}

namespace {

void check_pripel(const PripelResult& result) {
  const auto& diagnostics = result.diagnostics;
  if (!std::isfinite(diagnostics.epsilon) || diagnostics.epsilon <= 0.0 ||
      diagnostics.released_trace_count != result.log.trace_count() ||
      diagnostics.exact_matches + diagnostics.nearest_matches +
              diagnostics.synthesized_traces !=
          diagnostics.released_trace_count ||
      diagnostics.synthesized_events > result.log.event_count())
    throw std::invalid_argument("pripel result is inconsistent");
}

}  // namespace

std::string pripel_cases_json(const PripelResult& result) {
  check_pripel(result);
  using Path = std::vector<std::string_view>;
  std::map<Path, std::size_t> places;
  std::vector<const Path*> paths;
  std::vector<std::size_t> path_of;
  path_of.reserve(result.log.traces.size());
  for (const auto& trace : result.log.traces) {
    Path path;
    path.reserve(trace.events.size());
    for (const auto& event : trace.events) path.push_back(event.activity);
    const auto [found, fresh] = places.try_emplace(std::move(path), paths.size());
    if (fresh) paths.push_back(&found->first);
    path_of.push_back(found->second);
  }
  std::ostringstream out;
  out << "{\"family\":\"PRIPEL\",\"diagnostics\":" << result.diagnostics.to_json() << ",\"paths\":[";
  for (std::size_t i = 0; i < paths.size(); ++i) {
    out << (i ? ",[" : "[");
    for (std::size_t j = 0; j < paths[i]->size(); ++j) {
      if (j) out << ',';
      write_json_string(out, (*paths[i])[j]);
    }
    out << ']';
  }
  out << "],\"cases\":";
  write_released_cases(out, path_of.size(), [&](std::size_t i) -> std::string_view { return result.log.traces[i].case_id; },
                       [&](std::size_t i) { return path_of[i]; });
  out << '}';
  return out.str();
}

std::string projected_trace_json(const Trace& trace) {
  std::ostringstream out;
  write_projected_trace(out, trace);
  return out.str();
}

bool write_pripel_json(const PripelResult& result, const std::function<bool(std::string_view)>& write) {
  check_pripel(result);
  {
    std::ostringstream out;
    out << "{\"family\":\"PRIPEL\",\"diagnostics\":"
        << result.diagnostics.to_json() << ",\"log\":";
    write_projected_log_head(out, result.log);
    if (!write(out.str())) return false;
  }
  // A few thousand traces at a time, written side by side and in their order.
  constexpr std::size_t kSide = 4, kTraces = 512;
  const auto& traces = result.log.traces;
  for (std::size_t first = 0; first < traces.size(); first += kSide * kTraces) {
    std::array<std::string, kSide> parts;
    detail::in_parallel_parts(kSide, 1, [&](std::size_t begin, std::size_t end) {
      for (auto part = begin; part < end; ++part) {
        std::ostringstream out;
        const auto last = std::min(traces.size(), first + (part + 1) * kTraces);
        for (auto i = first + part * kTraces; i < last; ++i) {
          if (i) out << ',';
          write_projected_trace(out, traces[i]);
        }
        parts[part] = std::move(out).str();
      }
    });
    for (const auto& part : parts)
      if (!part.empty() && !write(part)) return false;
  }
  return write("]}}");
}

std::string pripel_json(const PripelResult& result) {
  std::string out;
  write_pripel_json(result, [&](std::string_view part) {
    out += part;
    return true;
  });
  return out;
}

std::string chaotic_activities_json(const ChaoticActivitiesResult& result) {
  if (!std::isfinite(result.diagnostics.alpha) ||
      result.diagnostics.alpha < 0.0)
    throw std::invalid_argument("chaotic activity alpha must be finite and non-negative");
  for (const auto& row : result.activities) {
    if (!std::isfinite(row.entropy) || !std::isfinite(row.entropy_smooth) ||
        !std::isfinite(row.entropy_gain) ||
        !std::isfinite(row.chaotic_score))
      throw std::invalid_argument("chaotic activity metrics must be finite");
  }
  std::ostringstream out;
  out << "{\"family\":\"CHAOTIC_ACTIVITIES\",\"variant\":\"NIEK_SIDOROVA\",\"alpha\":"
      << std::setprecision(17) << result.diagnostics.alpha
      << ",\"activities\":[";
  for (std::size_t i = 0; i < result.activities.size(); ++i) {
    if (i) out << ',';
    const auto& row = result.activities[i];
    out << "{\"activity\":";
    write_json_string(out, row.activity);
    out << ",\"frequency\":" << row.frequency
        << ",\"entropy\":" << std::setprecision(17) << row.entropy
        << ",\"entropy_smooth\":" << row.entropy_smooth
        << ",\"entropy_gain\":" << row.entropy_gain
        << ",\"chaotic_score\":" << row.chaotic_score << '}';
  }
  const auto& diagnostics = result.diagnostics;
  out << "],\"diagnostics\":{\"activity_count\":"
      << diagnostics.activity_count << ",\"event_count\":"
      << diagnostics.event_count << ",\"output_truncated\":"
      << (diagnostics.output_truncated ? "true" : "false")
      << ",\"message\":";
  write_json_string(out, diagnostics.message);
  out << "}}";
  return out.str();
}

std::string passed_time_json(const PassedTimeResult& result) {
  // On an upload's frame a pair whose times are missing has no mean, and
  // pm4py reports NaN; that is written as null. Infinite values stay an error.
  const auto write_value = [](std::ostringstream& out, double value,
                              const char* what) {
    if (std::isnan(value)) {
      out << "null";
      return;
    }
    if (!std::isfinite(value)) throw std::invalid_argument(what);
    out << std::setprecision(17) << value;
  };
  const auto write_entries = [&](std::ostringstream& out,
                                 const std::vector<PassedTimeEntry>& entries) {
    out << '[';
    for (std::size_t i = 0; i < entries.size(); ++i) {
      if (i) out << ',';
      const auto& entry = entries[i];
      out << "{\"activity\":";
      write_json_string(out, entry.activity);
      out << ",\"performance\":";
      write_value(out, entry.performance,
                  "passed time performance must be finite");
      out << ",\"frequency\":" << entry.frequency << '}';
    }
    out << ']';
  };
  std::ostringstream out;
  out << "{\"family\":\"PASSED_TIME\",\"variant\":\""
      << passed_time_variant_name(result.variant) << "\",\"activity\":";
  write_json_string(out, result.activity);
  out << ",\"pre\":";
  write_entries(out, result.pre);
  out << ",\"post\":";
  write_entries(out, result.post);
  out << ",\"pre_avg_perf\":";
  write_value(out, result.pre_avg_perf, "passed time averages must be finite");
  out << ",\"post_avg_perf\":";
  write_value(out, result.post_avg_perf, "passed time averages must be finite");
  out << '}';
  return out.str();
}

std::string service_time_json(const ServiceTimeResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"SERVICE_TIME\",\"variant\":\"CLASSIC\",\"aggregation\":\""
      << service_time_aggregation_name(result.aggregation)
      << "\",\"values\":{";
  std::size_t index = 0;
  // NaN (an upload's activity whose durations are all NaT) is written as null.
  for (const auto& [activity, value] : result.values) {
    if (std::isinf(value))
      throw std::invalid_argument("service time values must be finite");
    if (index++) out << ',';
    write_activity_label(out, activity);
    out << ':';
    if (std::isnan(value)) out << "null";
    else out << std::setprecision(17) << value;
  }
  out << "}}";
  return out.str();
}

std::string rework_json(const ReworkResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"REWORK\",\"variant\":\""
      << rework_variant_name(result.variant) << '\"';
  if (result.variant == ReworkVariant::kActivities) {
    out << ",\"activity_cases\":{";
    std::size_t index = 0;
    for (const auto& [activity, count] : result.activity_cases) {
      if (index++) out << ',';
      write_activity_label(out, activity);
      out << ':' << count;
    }
    out << '}';
  } else if (result.variant == ReworkVariant::kCases) {
    out << ",\"cases\":{";
    std::size_t index = 0;
    for (const auto& [case_id, stats] : result.cases) {
      if (index++) out << ',';
      write_activity_label(out, case_id);
      out << ":{\"number_activities\":" << stats.number_activities
          << ",\"rework\":" << stats.rework << '}';
    }
    out << '}';
  } else {
    throw std::invalid_argument("rework: unknown variant");
  }
  out << '}';
  return out.str();
}

std::string cycle_time_json(const CycleTimeResult& result) {
  // A start after its completion gives a negative cycle time, which the
  // reference reports as is.
  if (!std::isfinite(result.cycle_time))
    throw std::invalid_argument("cycle time must be finite");
  std::ostringstream out;
  out << "{\"family\":\"CYCLE_TIME\",\"variant\":\"CLASSIC\","
      << "\"cycle_time\":" << std::setprecision(17) << result.cycle_time
      << ",\"instances\":" << result.instances
      << ",\"timed_events\":" << result.timed_events << '}';
  return out.str();
}

std::string case_arrival_json(const CaseArrivalResult& result) {
  // NaN (the DataFrame path's mean over a single case's empty gap series) is
  // written as null; infinities and negative averages are refused.
  const auto valid = [](double value) {
    return std::isnan(value) || (std::isfinite(value) && value >= 0.0);
  };
  if (!valid(result.arrival_average) || !valid(result.dispersion_average)) {
    throw std::invalid_argument(
        "case arrival averages must be finite and non-negative");
  }
  std::ostringstream out;
  // Shortest round-trip numbers: six significant digits would turn a one
  // microsecond gap in 2026 into a different value than the reference.
  out << "{\"family\":\"CASE_ARRIVAL\",\"variant\":\"CLASSIC\","
      << "\"arrival_average\":";
  write_finite_or_null(out, result.arrival_average);
  out << ",\"dispersion_average\":";
  write_finite_or_null(out, result.dispersion_average);
  out << ",\"timed_starts\":" << result.timed_starts
      << ",\"timed_ends\":" << result.timed_ends << '}';
  return out.str();
}

std::string case_statistics_json(const CaseStatisticsResult& result) {
  (void)case_statistics_sort_name(result.options.sort_by);
  // A trace whose last event precedes its first has a negative duration,
  // which the reference reports as is; NaN (an upload's case whose timestamp
  // cells are all NaT) is written as null.
  for (const auto& entry : result.cases) {
    if (std::isinf(entry.start_time) || std::isinf(entry.end_time) ||
        std::isinf(entry.case_duration)) {
      throw std::invalid_argument("case statistics values must be finite");
    }
  }
  std::ostringstream out;
  out << "{\"family\":\"CASE_STATISTICS\",\"variant\":\"CLASSIC\""
      << ",\"case_id_key\":";
  write_json_string(out, result.options.case_id_key);
  out << ",\"timestamp_key\":";
  write_json_string(out, result.options.timestamp_key);
  out << ",\"enable_sort\":"
      << (result.options.enable_sort ? "true" : "false")
      << ",\"sort_by\":";
  write_json_string(out, case_statistics_sort_name(result.options.sort_by));
  out << ",\"sort_ascending\":"
      << (result.options.sort_ascending ? "true" : "false")
      << ",\"max_cases\":" << result.options.max_cases
      << ",\"use_business_hours\":"
      << (result.options.use_business_hours ? "true" : "false")
      << ",\"cases\":[";
  for (std::size_t i = 0; i < result.cases.size(); ++i) {
    if (i != 0) out << ',';
    const auto& entry = result.cases[i];
    out << "{\"case_id\":";
    write_json_string(out, entry.case_id);
    const auto number = [&](double value) {
      if (std::isnan(value)) out << "null";
      else out << std::setprecision(17) << value;
    };
    out << ",\"start_time\":";
    number(entry.start_time);
    out << ",\"end_time\":";
    number(entry.end_time);
    out << ",\"case_duration\":";
    number(entry.case_duration);
    out << '}';
  }
  out << "]}";
  return out.str();
}

std::string attribute_statistics_json(
    const AttributeStatisticsResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"ATTRIBUTE_STATISTICS\",\"scope\":\""
      << attribute_statistics_scope_name(result.scope)
      << "\",\"attribute_key\":";
  write_json_string(out, result.attribute_key);
  out << ",\"keep_once_per_case\":"
      << (result.keep_once_per_case ? "true" : "false")
      << ",\"values\":{";
  // `values` keys follow `entries` (the reference's value_counts order), each
  // text at its first entry; a hand-built result whose entries do not cover
  // exactly the map's keys keeps name order.
  std::vector<std::string> value_order;
  {
    std::set<std::string> listed;
    for (const auto& entry : result.entries)
      if (listed.insert(entry.value).second) value_order.push_back(entry.value);
    const bool covered =
        listed.size() == result.values.size() &&
        std::all_of(listed.begin(), listed.end(),
                    [&](const std::string& key) { return result.values.contains(key); });
    if (!covered) {
      value_order.clear();
      for (const auto& [value, count] : result.values) {
        (void)count;
        value_order.push_back(value);
      }
    }
  }
  std::size_t index = 0;
  for (const auto& value : value_order) {
    if (index++) out << ',';
    write_json_string(out, value);
    out << ':' << result.values.at(value);
  }
  out << "},\"entries\":[";
  for (std::size_t i = 0; i < result.entries.size(); ++i) {
    if (i) out << ',';
    out << "{\"value\":";
    write_json_string(out, result.entries[i].value);
    out << ",\"type\":";
    write_json_string(out, result.entries[i].type);
    out << ",\"count\":" << result.entries[i].count << '}';
  }
  out << "]}";
  return out.str();
}

std::string attribute_distribution_json(
    const AttributeDistributionResult& result) {
  if (result.labels.size() != result.counts.size())
    throw std::invalid_argument(
        "attribute distribution labels and counts must have equal length");
  (void)event_distribution_name(result.options.distribution);
  std::ostringstream out;
  out << "{\"family\":\"ATTRIBUTE_DISTRIBUTION\",\"variant\":\""
      << event_distribution_name(result.options.distribution)
      << "\",\"timestamp_key\":";
  write_json_string(out, result.options.timestamp_key);
  out << ",\"labels\":[";
  for (std::size_t i = 0; i < result.labels.size(); ++i) {
    if (i != 0) out << ',';
    write_json_string(out, result.labels[i]);
  }
  out << "],\"counts\":[";
  for (std::size_t i = 0; i < result.counts.size(); ++i) {
    if (i != 0) out << ',';
    out << result.counts[i];
  }
  out << "],\"timed_events\":" << result.timed_events << '}';
  return out.str();
}

std::string attribute_kde_json(const AttributeKdeResult& result) {
  if (result.x.size() != result.y.size())
    throw std::invalid_argument("attribute KDE x and y must have equal length");
  const auto variant = attribute_kde_variant_name(result.variant);
  for (std::size_t i = 0; i < result.x.size(); ++i) {
    if (!std::isfinite(result.x[i]) || !std::isfinite(result.y[i]) ||
        result.y[i] < 0.0 ||
        (i != 0 && result.x[i] < result.x[i - 1])) {
      throw std::invalid_argument(
          "attribute KDE points must be finite, ordered, and non-negative");
    }
  }
  if (result.attribute_key.empty())
    throw std::invalid_argument("attribute KDE attribute key is empty");
  std::ostringstream out;
  out << "{\"family\":\"ATTRIBUTE_KDE\",\"variant\":\""
      << variant << "\",\"attribute_key\":";
  write_json_string(out, result.attribute_key);
  out << ",\"x\":[";
  for (std::size_t i = 0; i < result.x.size(); ++i) {
    if (i != 0) out << ',';
    out << std::setprecision(17) << result.x[i];
  }
  out << "],\"y\":[";
  for (std::size_t i = 0; i < result.y.size(); ++i) {
    if (i != 0) out << ',';
    out << std::setprecision(17) << result.y[i];
  }
  out << "]}";
  return out.str();
}

std::string boundary_activities_json(const BoundaryActivitiesResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"BOUNDARY_ACTIVITIES\",\"variant\":\""
      << boundary_activities_variant_name(result.variant)
      << "\",\"starts\":{";
  // Keys in first appearance, as the reference dicts; a result built by hand
  // whose order vector does not list exactly the map's keys falls back to
  // name order.
  const auto write_counts = [&](const std::map<std::string, std::uint64_t>& counts,
                                const std::vector<std::string>& order) {
    const bool ordered =
        order.size() == counts.size() &&
        std::set<std::string>(order.begin(), order.end()).size() == order.size() &&
        std::all_of(order.begin(), order.end(),
                    [&](const std::string& key) { return counts.contains(key); });
    std::size_t index = 0;
    const auto write = [&](const std::string& activity, std::uint64_t count) {
      if (index++) out << ',';
      write_activity_label(out, activity);
      out << ':' << count;
    };
    if (ordered) {
      for (const auto& activity : order) write(activity, counts.at(activity));
    } else {
      for (const auto& [activity, count] : counts) write(activity, count);
    }
  };
  write_counts(result.starts, result.start_order);
  out << "},\"ends\":{";
  write_counts(result.ends, result.end_order);
  out << "}}";
  return out.str();
}

std::string activity_position_summary_json(
    const ActivityPositionSummary& result) {
  std::ostringstream out;
  out << "{\"family\":\"ACTIVITY_POSITION_SUMMARY\",\"variant\":\""
      << activity_position_summary_variant_name(result.variant)
      << "\",\"activity\":";
  write_json_string(out, result.activity);
  out << ",\"activity_key\":";
  write_json_string(out, result.activity_key);
  // [position, count] pairs: a JSON object would let readers reorder the
  // integer-like keys.
  out << ",\"positions\":[";
  for (std::size_t i = 0; i < result.positions.size(); ++i) {
    if (i) out << ',';
    out << '[' << result.positions[i].first << ',' << result.positions[i].second << ']';
  }
  out << "]}";
  return out.str();
}

std::string variant_statistics_json(const VariantStatisticsResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"VARIANT_STATISTICS\",\"variant\":\""
      << variant_statistics_variant_name() << "\",\"activity_key\":";
  write_json_string(out, result.activity_key);
  out << ",\"variants\":[";
  for (std::size_t i = 0; i < result.variants.size(); ++i) {
    if (i) out << ',';
    const auto& entry = result.variants[i];
    out << "{\"activities\":[";
    for (std::size_t j = 0; j < entry.activities.size(); ++j) {
      if (j) out << ',';
      write_json_string(out, entry.activities[j]);
    }
    out << "],\"count\":" << entry.count
        << ",\"probability\":" << std::setprecision(17)
        << entry.probability << '}';
  }
  out << "]}";
  return out.str();
}

std::string organizational_sna_json(const OrganizationalSnaResult& result) {
  const char* variant = nullptr;
  switch (result.variant) {
    case OrganizationalSnaVariant::kWorkingTogether: variant = "working_together"; break;
    case OrganizationalSnaVariant::kSubcontracting: variant = "subcontracting"; break;
    case OrganizationalSnaVariant::kJointActivities: variant = "jointactivities"; break;
    case OrganizationalSnaVariant::kHandover: variant = "handover"; break;
    case OrganizationalSnaVariant::kHandoverPandas: variant = "handover_pandas"; break;
    case OrganizationalSnaVariant::kWorkingTogetherPandas: variant = "working_together_pandas"; break;
    case OrganizationalSnaVariant::kSubcontractingPandas: variant = "subcontracting_pandas"; break;
    case OrganizationalSnaVariant::kJointActivitiesPandas: variant = "jointactivities_pandas"; break;
  }
  if (variant == nullptr)
    throw std::invalid_argument("organizational SNA result has an unknown variant");
  const bool directed = result.variant == OrganizationalSnaVariant::kHandover ||
      result.variant == OrganizationalSnaVariant::kHandoverPandas ||
      result.variant == OrganizationalSnaVariant::kSubcontracting ||
      result.variant == OrganizationalSnaVariant::kSubcontractingPandas;
  if (result.directed != directed ||
      result.diagnostics.resource_count != result.resources.size() ||
      result.diagnostics.edge_count != result.edges.size())
    throw std::invalid_argument("organizational SNA result is inconsistent");
  if (std::set<std::string>(result.resources.begin(), result.resources.end()).size() !=
      result.resources.size())
    throw std::invalid_argument("organizational SNA resources must be unique");
  for (const auto& edge : result.edges)
    if (edge.source >= result.resources.size() || edge.target >= result.resources.size() ||
        std::isinf(edge.weight))
      throw std::invalid_argument("organizational SNA edge is invalid");
  std::ostringstream out;
  out << "{\"family\":\"ORGANIZATIONAL_SNA\",\"variant\":";
  write_json_string(out, variant);
  out << ",\"directed\":" << (result.directed ? "true" : "false")
      << ",\"resources\":[";
  for (std::size_t i = 0; i < result.resources.size(); ++i) {
    if (i) out << ',';
    write_json_string(out, result.resources[i]);
  }
  out << "],\"edges\":[";
  for (std::size_t i = 0; i < result.edges.size(); ++i) {
    if (i) out << ',';
    const auto& edge = result.edges[i];
    out << "{\"source\":" << edge.source << ",\"target\":"
        << edge.target << ",\"weight\":";
    // A degenerate joint-activities correlation is NaN in the reference;
    // JSON has no NaN, so it is written as null.
    if (std::isnan(edge.weight)) out << "null";
    else out << std::setprecision(17) << edge.weight;
    out << '}';
  }
  const auto& d = result.diagnostics;
  out << "],\"diagnostics\":{\"computed\":"
      << (d.computed ? "true" : "false") << ",\"output_truncated\":"
      << (d.output_truncated ? "true" : "false")
      << ",\"trace_count\":" << d.trace_count
      << ",\"event_count\":" << d.event_count
      << ",\"resource_count\":" << d.resource_count
      << ",\"edge_count\":" << d.edge_count << ",\"message\":";
  write_json_string(out, d.message);
  out << "}}";
  return out.str();
}

std::string network_analysis_json(const NetworkAnalysisResult& result) {
  if (result.variant != NetworkAnalysisVariant::kDataframe)
    throw std::invalid_argument("network analysis result has an unknown variant");
  std::size_t performance_values = 0;
  std::uint64_t links = 0;
  for (const auto& edge : result.edges) {
    // Present empty labels are valid nodes and activities (the reference
    // groups "" like any other string); only a count of zero is malformed.
    if (edge.count == 0 ||
        std::any_of(edge.performance.begin(), edge.performance.end(),
                    [](double value) { return std::isinf(value); }))
      throw std::invalid_argument("network analysis edge is invalid");
    links += edge.count;
    performance_values += edge.performance.size();
  }
  const auto& diagnostics = result.diagnostics;
  if (diagnostics.row_count != result.edges.size() ||
      diagnostics.link_count < links ||
      diagnostics.performance_value_count < performance_values ||
      (!diagnostics.output_truncated &&
       (diagnostics.link_count != links || diagnostics.performance_value_count != performance_values)))
    throw std::invalid_argument("network analysis diagnostics are inconsistent");
  std::ostringstream out;
  out << "{\"family\":\"NETWORK_ANALYSIS\",\"variant\":\"dataframe\",\"edges\":[";
  for (std::size_t i = 0; i < result.edges.size(); ++i) {
    if (i) out << ',';
    const auto& e = result.edges[i];
    out << "{\"source\":"; write_json_string(out, e.source);
    out << ",\"target\":"; write_json_string(out, e.target);
    out << ",\"activity\":"; write_json_string(out, e.activity);
    out << ",\"count\":" << e.count << ",\"performance\":[";
    for (std::size_t j = 0; j < e.performance.size(); ++j) {
      if (j) out << ',';
      // A NaT in a joined row is pandas' NaN difference (review AY1-3).
      if (std::isnan(e.performance[j])) out << "null";
      else out << std::setprecision(17) << e.performance[j];
    }
    out << "]}";
  }
  const auto& d = result.diagnostics;
  out << "],\"diagnostics\":{\"computed\":" << (d.computed ? "true" : "false")
      << ",\"output_truncated\":" << (d.output_truncated ? "true" : "false")
      << ",\"trace_count\":" << d.trace_count << ",\"event_count\":" << d.event_count
      << ",\"link_count\":" << d.link_count << ",\"row_count\":" << d.row_count
      << ",\"performance_value_count\":" << d.performance_value_count << ",\"message\":";
  write_json_string(out, d.message);
  out << "}}";
  return out.str();
}

std::string role_discovery_json(const RoleDiscoveryResult& result) {
  const char* variant = nullptr;
  switch (result.variant) {
    case RoleDiscoveryVariant::kLog: variant = "log"; break;
    case RoleDiscoveryVariant::kPandas: variant = "pandas"; break;
  }
  if (variant == nullptr)
    throw std::invalid_argument("role discovery result has an unknown variant");
  std::set<std::string> activities;
  std::set<std::string> resources;
  for (const auto& role : result.roles) {
    if (role.activities.empty() || role.resources.empty())
      throw std::invalid_argument("role discovery contains an empty role");
    for (const auto& activity : role.activities)
      // An empty name is a value of a DataFrame-path log (an XES "" cell).
      if (!activities.insert(activity).second)
        throw std::invalid_argument("role discovery activities are invalid");
    for (const auto& resource : role.resources) {
      if (resource.count == 0)
        throw std::invalid_argument("role discovery resource is invalid");
      resources.insert(resource.name);
    }
  }
  if (result.diagnostics.role_count != result.roles.size() ||
      result.diagnostics.activity_count != activities.size() ||
      result.diagnostics.resource_count != resources.size())
    throw std::invalid_argument("role discovery diagnostics are inconsistent");
  std::ostringstream out;
  out << "{\"family\":\"ROLE_DISCOVERY\",\"variant\":\""
      << variant << "\",\"roles\":[";
  for (std::size_t i = 0; i < result.roles.size(); ++i) {
    if (i) out << ',';
    const auto& role = result.roles[i];
    out << "{\"activities\":[";
    for (std::size_t j = 0; j < role.activities.size(); ++j) {
      if (j) out << ','; write_json_string(out, role.activities[j]);
    }
    out << "],\"resources\":[";
    for (std::size_t j = 0; j < role.resources.size(); ++j) {
      if (j) out << ',';
      out << "{\"name\":";
      write_json_string(out, role.resources[j].name);
      out << ",\"count\":" << role.resources[j].count << '}';
    }
    out << "]}";
  }
  const auto& d = result.diagnostics;
  out << "],\"diagnostics\":{\"computed\":" << (d.computed ? "true" : "false")
      << ",\"output_truncated\":" << (d.output_truncated ? "true" : "false")
      << ",\"trace_count\":" << d.trace_count << ",\"event_count\":" << d.event_count
      << ",\"activity_count\":" << d.activity_count << ",\"resource_count\":" << d.resource_count
      << ",\"role_count\":" << d.role_count << ",\"message\":";
  write_json_string(out, d.message); out << "}}";
  return out.str();
}

std::string temporal_conformance_json(
    const TemporalConformanceResult& result) {
  std::size_t deviation_count = 0;
  for (const auto& trace : result) {
    for (const auto& deviation : trace) {
      if (!std::isfinite(deviation.elapsed_seconds) ||
          !std::isfinite(deviation.standard_deviation_distance) ||
          deviation.elapsed_seconds < 0.0 ||
          deviation.standard_deviation_distance < 0.0) {
        throw std::invalid_argument(
            "temporal conformance contains an invalid deviation");
      }
      ++deviation_count;
    }
  }
  std::ostringstream out;
  out << "{\"family\":\"TEMPORAL_PROFILE_CONFORMANCE\",\"trace_count\":"
      << result.size() << ",\"deviation_count\":" << deviation_count
      << ",\"traces\":[";
  for (std::size_t trace_index = 0; trace_index < result.size();
       ++trace_index) {
    if (trace_index) out << ',';
    out << '[';
    const auto& trace = result[trace_index];
    for (std::size_t index = 0; index < trace.size(); ++index) {
      if (index) out << ',';
      const auto& deviation = trace[index];
      out << "{\"case_id\":";
      write_json_string(out, deviation.case_id);
      out << ",\"source\":";
      write_json_string(out, deviation.source);
      out << ",\"target\":";
      write_json_string(out, deviation.target);
      out << ",\"elapsed_seconds\":" << std::setprecision(17)
          << deviation.elapsed_seconds
          << ",\"standard_deviation_distance\":";
      // A zero-variance pair scores the reference's integer sys.maxsize,
      // which the double 2**63 would round up.
      if (deviation.zero_variance_sentinel)
        out << "9223372036854775807";
      else
        out << std::setprecision(17) << deviation.standard_deviation_distance;
      out << '}';
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

namespace detail {

std::optional<std::string> temporal_conformance_compact_json(const TemporalConformanceResult& result) {
  std::size_t deviation_count = 0;
  std::unordered_map<std::string_view, std::unordered_map<std::string_view, std::size_t>> pair_at;
  std::vector<std::pair<std::string_view, std::string_view>> pairs;
  for (const auto& trace : result) {
    for (const auto& deviation : trace) {
      if (!std::isfinite(deviation.elapsed_seconds) ||
          !std::isfinite(deviation.standard_deviation_distance) ||
          deviation.elapsed_seconds < 0.0 ||
          deviation.standard_deviation_distance < 0.0) {
        throw std::invalid_argument(
            "temporal conformance contains an invalid deviation");
      }
      if (deviation.case_id != trace.front().case_id) return std::nullopt;
      if (pair_at[deviation.source].try_emplace(deviation.target, pairs.size()).second)
        pairs.emplace_back(deviation.source, deviation.target);
      ++deviation_count;
    }
  }
  std::ostringstream out;
  out << "{\"family\":\"TEMPORAL_PROFILE_CONFORMANCE\",\"trace_count\":"
      << result.size() << ",\"deviation_count\":" << deviation_count
      << ",\"pairs\":[";
  for (std::size_t at = 0; at < pairs.size(); ++at) {
    if (at) out << ',';
    out << '[';
    write_json_string(out, pairs[at].first);
    out << ',';
    write_json_string(out, pairs[at].second);
    out << ']';
  }
  out << "],\"traces\":[";
  for (std::size_t trace_index = 0; trace_index < result.size(); ++trace_index) {
    if (trace_index) out << ',';
    out << '[';
    const auto& trace = result[trace_index];
    if (!trace.empty()) write_json_string(out, trace.front().case_id);
    for (const auto& deviation : trace) {
      out << ',' << pair_at.find(deviation.source)->second.find(deviation.target)->second << ','
          << std::setprecision(17) << deviation.elapsed_seconds << ',';
      // A zero-variance pair scores the reference's integer sys.maxsize.
      if (deviation.zero_variance_sentinel)
        out << "9223372036854775807";
      else
        out << std::setprecision(17) << deviation.standard_deviation_distance;
    }
    out << ']';
  }
  out << "]}";
  return out.str();
}

}  // namespace detail

std::string footprint_json(const Footprint& footprint,
                           const DirectlyFollowsGraph& graph) {
  validate_footprint(footprint, graph);
  std::ostringstream out;
  write_footprint(out, footprint, graph);
  return out.str();
}

}  // namespace minera
