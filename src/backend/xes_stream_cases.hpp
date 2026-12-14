#pragma once

// pm4py's EventLog glued back from an XES upload's EventStream (round IM,
// observed black-box; see xes_stream_statistics.hpp): the rows in file
// order, glued by their case:concept:name legacy object.

#include "minera/activity_alias.hpp"
#include "frame_cells.hpp"
#include "python_scalar.hpp"
#include "xes_frame_batches.hpp"
#include "xes_legacy_cell.hpp"

#include <cmath>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace minera::detail {

// Set while a route reads an XES stream session as pm4py's log modules do
// (round IN): the EventStream glued back into an EventLog first.
inline thread_local bool g_xes_stream_glue = false;
class XesStreamGlue {
 public:
  explicit XesStreamGlue(bool on) : previous_(g_xes_stream_glue) { g_xes_stream_glue = on; }
  ~XesStreamGlue() { g_xes_stream_glue = previous_; }
  XesStreamGlue(const XesStreamGlue&) = delete;
  XesStreamGlue& operator=(const XesStreamGlue&) = delete;

 private:
  bool previous_;
};
inline bool xes_stream_glue() { return g_xes_stream_glue; }

struct XesStreamLog {
  std::vector<FrameRow> rows;                    // file order
  std::vector<std::vector<std::size_t>> cases;   // row indices, first appearance
};

inline std::string xes_stream_object_key(const python::Scalar& value, const void* owner) {
  auto key = python::identity(value);
  // A NaN is its own object: equal to nothing but itself.
  if (value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real))
    key += "@" + std::to_string(reinterpret_cast<std::uintptr_t>(owner));
  return key;
}

// nullopt outside the model (no XES upload frame, a case id the legacy model
// cannot tell); KeyError 'case:concept:name' for a row without one.
inline std::optional<XesStreamLog> xes_stream_log(const EventLog& log) {
  if (!xes_upload_frame(log)) return std::nullopt;
  XesStreamLog out{frame_rows(log), {}};
  std::unordered_map<std::string, std::size_t> index;
  static const std::string kCase = "case:concept:name";
  for (std::size_t at = 0; at < out.rows.size(); ++at) {
    const auto& row = out.rows[at];
    const auto cell = xes_batch_legacy_cell(row, kCase);
    if (cell.state == LegacyDeclareCell::State::kAbsent) throw std::invalid_argument(xes_batch_key_error(kCase));
    if (cell.state != LegacyDeclareCell::State::kValue) return std::nullopt;
    const auto [it, fresh] = index.try_emplace(xes_stream_object_key(cell.value, &row.trace), out.cases.size());
    if (fresh) out.cases.emplace_back();
    out.cases[it->second].push_back(at);
  }
  return out;
}

// An event's legacy object after the glue: the case: keys moved to the
// trace, so they are absent from every event.
inline LegacyDeclareCell xes_stream_event_cell(const FrameRow& row, const std::string& key) {
  if (key.starts_with("case:")) {
    LegacyDeclareCell absent;
    absent.state = LegacyDeclareCell::State::kAbsent;
    return absent;
  }
  return legacy_declare_cell(row.event, key);
}

inline std::string xes_stream_key(const std::string& key, const char* alias, const char* standard) {
  return key.empty() || (key == alias && (std::string_view(alias) != "activity" || activity_alias_key(key))) ? std::string(standard) : key;
}

// A dict keyed by Python objects, in insertion order, each key named by the
// str() of the first object inserted. Keys that print alike but differ (str
// '2' beside int 2, two NaN objects) stay apart (round KE): a later one takes
// a trailing U+001F per earlier copy, dropped when written
// (printed_activity_label), so the JSON holds each key as pm4py's dict does.
template <typename Value>
struct XesStreamDict {
  std::unordered_map<std::string, std::size_t> index;
  std::vector<std::string> names;
  std::vector<Value> values;
  std::unordered_map<std::string, std::size_t> printed;
  Value& at(const std::string& key, const python::Scalar& object) {
    const auto [it, fresh] = index.try_emplace(key, values.size());
    if (fresh) {
      auto shown = python::str(object);
      const auto copies = printed[shown]++;
      names.push_back(std::move(shown) + std::string(copies, '\x1f'));
      values.emplace_back();
    }
    return values[it->second];
  }
};

}  // namespace minera::detail
