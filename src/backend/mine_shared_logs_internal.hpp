#pragma once

// Ways for one mine to read the checked log itself where a miner's
// preparation would only copy it (round LQ): the Alpha miner's activity
// projection and the Inductive miner's field selection come back equal to
// the log on its canonical keys, so the opening mine shares the log instead
// of copying it (and the Inductive miner prepares once, not twice).

#include <optional>
#include <string>

#include "minera/alpha_miner.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/process_tree.hpp"

namespace minera::detail {

// Whether normalize_alpha_event_log(log, options) would return `log`
// unchanged in every field. Raises what normalize_alpha_event_log raises on
// a log it answers true for (the row limit, an event without the key).
[[nodiscard]] bool alpha_event_log_is_normalized(const EventLog& log,
                                                 const AlphaMinerOptions& options);

// Whether prepare_inductive_event_log(log, options) would return `log`
// unchanged in every field (round MB: the opening mine copied BPIC 2017's
// applications whole only to find the copy equal, ~1.4 s of CPU on the
// Inductive miner's thread and a log's worth of memory). False on anything
// else, including a log the preparation raises on: the caller then
// prepares, and compares, as before.
[[nodiscard]] bool inductive_event_log_is_prepared(const EventLog& log, const InductiveMinerOptions& options);

// The key the log's activities were read from, when a reader of that key on
// the log meets what a reader of options.activity_key meets on the prepared
// copy, so the log can stand for the copy (round MW: a CSV whose activity
// column has another name than concept:name, as nearly every spreadsheet's,
// was copied whole for the name alone on every open and filter). Null where
// the copy differs in more than that name.
[[nodiscard]] std::optional<std::string> inductive_event_log_activity_source(const EventLog& log,
                                                                             const InductiveMinerOptions& options);

// discover_process_tree(event_log, options) when `prepared` is
// prepare_inductive_event_log(event_log, options) (or the log itself where
// that preparation changes nothing): the tree, without preparing again.
[[nodiscard]] ProcessTree discover_process_tree_prepared(const EventLog& event_log,
                                                         const EventLog& prepared,
                                                         const InductiveMinerOptions& options);

// discover_process_tree(EventDataView(log), options) when `prepared` is
// prepare_inductive_event_log(log, options) (or the log itself where that
// preparation changes nothing): the tree, without preparing again (round
// MF: the Process models view prepared BPIC 2017's applications twice, once
// for the tree and once for its answer, 2.1 s of a 4 s request).
[[nodiscard]] ProcessTree discover_process_tree_view_prepared(const EventLog& prepared,
                                                              const InductiveMinerOptions& options);

}  // namespace minera::detail
