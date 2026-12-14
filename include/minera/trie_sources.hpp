#pragma once

// The prefix tree on an upload's other shapes (round KF, observed black-box
// against pm4py 2.7.22): pm4py's log_to_trie reads its variants as each
// shape gives them (see trie.cpp).

#include <optional>

#include "minera/event_data.hpp"
#include "minera/event_log.hpp"
#include "minera/trie.hpp"

namespace minera {

// An XES upload's EventStream session (nullopt outside the model).
[[nodiscard]] std::optional<TrieModel> discover_trie_xes_stream(const EventLog& log, const TrieOptions& options);

// Any other EventStream session: the variants in their dict's order, no
// column checks.
[[nodiscard]] TrieModel discover_trie_stream(const EventLog& log, const TrieOptions& options);

// A LazyFrame session as pm4py's Polars variants read it.
[[nodiscard]] TrieModel discover_trie(const LazyEventTable& frame, const TrieOptions& options,
                                      bool xes_polars_strings);

}  // namespace minera
