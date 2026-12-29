#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

enum class LabelSplittingVariant {
  CONTEXTUAL,
  kContextual = CONTEXTUAL,
};

struct LabelSplittingOptions {
  LabelSplittingVariant variant = LabelSplittingVariant::CONTEXTUAL;
  std::string activity_key = "activity";
  std::string target_key = "activity";
  std::string activities_suffix = "_";
  std::size_t prefix_length = 2;
  std::size_t suffix_length = 2;
  double min_edge_weight = 0.0;
  std::vector<std::string> target_activities;
};

struct LabelSplittingResult {
  LabelSplittingVariant variant = LabelSplittingVariant::CONTEXTUAL;
  EventLog log;
};

// Round PO: the new label of every event, found before any event is written.
// A case is made when it is asked for, and holds the log's own events where
// its labels stay. The log must outlive this.
class LabelSplit {
 public:
  explicit LabelSplit(const EventLog& log, const LabelSplittingOptions& options = {});
  ~LabelSplit();
  LabelSplit(const LabelSplit&) = delete;
  LabelSplit& operator=(const LabelSplit&) = delete;

  [[nodiscard]] Trace relabelled(std::size_t trace) const;
  [[nodiscard]] EventLog first_cases(std::size_t most) const;
  // What the target field of an event reads now; null where it is no text.
  [[nodiscard]] const std::string* label(std::size_t trace, std::size_t event) const;
  // The events whose target field reads differently now, and whether that
  // field says something for all events.
  [[nodiscard]] std::uint64_t changed() const { return changed_; }
  [[nodiscard]] bool complete() const { return complete_; }

 private:
  struct Found;
  const EventLog& log_;
  std::unique_ptr<Found> found_;
  std::uint64_t changed_ = 0;
  bool complete_ = true;
};

[[nodiscard]] LabelSplittingResult split_activity_labels(
    const EventLog& log, const LabelSplittingOptions& options = {});

[[nodiscard]] inline LabelSplittingResult contextual_label_splitting(
    const EventLog& log, const LabelSplittingOptions& options = {}) {
  return split_activity_labels(log, options);
}

}  // namespace minera
