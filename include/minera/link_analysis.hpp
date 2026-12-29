#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

// Options for the classic event-link relation algorithm. Columns may name a
// first-class Event/Trace field (case_id, activity, timestamp, resource,
// lifecycle) or a generic event/trace attribute.
struct LinkAnalysisOptions {
  std::string out_column = "case_id";
  std::string in_column = "case_id";
  std::string sorting_column = "timestamp";
  // Name of the generated stable row-index field. JSON link endpoints retain
  // the legacy `index` field and also expose this configured name when it
  // differs, so callers can consume either contract.
  std::string index_column = "@@index";
  bool look_forward = true;
  bool keep_first_occurrence = false;
  bool propagate = false;
  std::size_t max_links = 1'000'000;
};

struct LinkAnalysisEvent {
  std::size_t index = 0;
  std::size_t trace_index = 0;
  std::size_t event_index = 0;
  std::string case_id;
  std::string activity;
  std::string timestamp;
  std::string value;
};

struct LinkAnalysisLink {
  LinkAnalysisEvent source;
  LinkAnalysisEvent target;
};

struct LinkAnalysisResult {
  LinkAnalysisOptions options;
  std::size_t event_count = 0;
  std::vector<LinkAnalysisLink> links;
};

[[nodiscard]] LinkAnalysisResult discover_link_analysis(
    const EventLog& log, const LinkAnalysisOptions& options = {});

[[nodiscard]] std::string link_analysis_json(
    const LinkAnalysisResult& result);

// Round PP: the links of discover_link_analysis counted instead of listed, for
// logs with more of them than anybody reads: "the next event of the case" of
// 1.4 million events are 1.3 million links, every later one 7 million.
class CountedLinks {
 public:
  struct Pair {
    std::string source, target;  // activities
    std::uint64_t links = 0;
  };
  struct Summary {
    std::uint64_t links = 0, across_cases = 0;
    std::size_t linked_events = 0, cases = 0;  // cases with a linked event
    std::vector<Pair> pairs;                   // the most frequent first
  };

  // Null where the links have to be listed to be known: they are to be
  // propagated, or the log's columns cannot be read as codes. `log` must live
  // as long as the result.
  [[nodiscard]] static std::shared_ptr<const CountedLinks> of(const EventLog& log, const LinkAnalysisOptions& options);

  virtual ~CountedLinks() = default;
  [[nodiscard]] virtual const Summary& summary() const = 0;
  [[nodiscard]] virtual std::size_t event_count() const = 0;
  // Every link by its earlier event and then its later one, as the log is
  // sorted, until `use` answers false.
  virtual void each(const std::function<bool(LinkAnalysisLink&&)>& use) const = 0;
};

}  // namespace minera
