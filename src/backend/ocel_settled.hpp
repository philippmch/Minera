// The memory of a log that stays open.
#pragma once

#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "minera/ocel.hpp"

namespace minera::detail {

// Writes the log's longer texts and its lists anew, close together. Those read
// from JSON lie scattered in what the document took: 80 MB of them, one or two
// to a page, held 900 MB of free memory back (round OH). The old ones go only
// once every new one is there, or the new ones would take their places; on one
// thread, since each has memory of its own to fill. For a log no other thread
// reads yet, after the document is gone.
inline void settle_ocel(Ocel& log) {
  struct Old {
    std::vector<std::string> texts;
    std::vector<std::vector<OcelAttribute>> lists;
    void text(std::string& text) {
      if (text.capacity() <= std::string().capacity()) return;
      texts.push_back(std::move(text));
      text = std::string(texts.back());
    }
    void list(std::vector<OcelAttribute>& list) {
      if (list.empty()) return;
      lists.push_back(std::move(list));
      list = lists.back();
    }
  };
  Old old;
  for (auto& event : log.events) {
    old.text(event.id);
    old.text(event.activity);
    old.text(event.timestamp);
    old.list(event.attributes);
  }
  for (auto& object : log.objects) {
    old.text(object.id);
    old.text(object.type);
    old.list(object.attributes);
  }
  for (auto& relation : log.relations) {
    old.text(relation.event_id);
    old.text(relation.object_id);
    old.text(relation.qualifier);
  }
  for (auto& relation : log.o2o) {
    old.text(relation.source_id);
    old.text(relation.target_id);
    old.text(relation.qualifier);
  }
  for (auto& change : log.object_changes) {
    old.text(change.object_id);
    old.text(change.object_type);
    old.text(change.timestamp);
    old.text(change.field);
    old.list(change.cells);
  }
}

// parse_ocel_json, or parse_ocel_json_literal_names, for a log that stays open: settled where it was read from a tree
// of the document. One read right from its text lies close together as it is (round PV: 469 and 450 MB).
[[nodiscard]] Ocel parse_ocel_json_to_keep(std::string_view json, const OcelJsonLimits& limits, bool literal_names);

}  // namespace minera::detail
