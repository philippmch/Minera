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

// Round KD: a key the request left unset keeps Minera's own default
// `activity` as the alias of the first-class activity (pm4py's default is
// concept:name), also on a literal source.
class ActivityAliasScope {
 public:
  explicit ActivityAliasScope(bool force_alias) noexcept : previous_(literal_activity_key_flag()) {
    if (force_alias) literal_activity_key_flag() = false;
  }
  ~ActivityAliasScope() { literal_activity_key_flag() = previous_; }
  ActivityAliasScope(const ActivityAliasScope&) = delete;
  ActivityAliasScope& operator=(const ActivityAliasScope&) = delete;

 private:
  bool previous_;
};

}  // namespace minera
