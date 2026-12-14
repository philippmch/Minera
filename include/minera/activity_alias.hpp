#pragma once

#include <string_view>

namespace minera {

// Minera's own selector alias `activity` reads an event's first-class
// activity (concept:name). pm4py has no such alias: on an XES upload the key
// `activity` names an attribute of that name, and an event without it is
// missing that key as for any other (round KC). The server scopes requests
// on XES uploads with LiteralActivityKeyScope; the core selectors then take
// `activity` literally.
inline bool& literal_activity_key_flag() noexcept {
  thread_local bool flag = false;
  return flag;
}

// The key `activity` as Minera's alias of the first-class activity.
inline bool activity_alias_key(std::string_view key) noexcept {
  return key == "activity" && !literal_activity_key_flag();
}

class LiteralActivityKeyScope {
 public:
  explicit LiteralActivityKeyScope(bool literal) noexcept : previous_(literal_activity_key_flag()) {
    if (literal) literal_activity_key_flag() = true;
  }
  ~LiteralActivityKeyScope() { literal_activity_key_flag() = previous_; }
  LiteralActivityKeyScope(const LiteralActivityKeyScope&) = delete;
  LiteralActivityKeyScope& operator=(const LiteralActivityKeyScope&) = delete;

 private:
  bool previous_;
};

}  // namespace minera
