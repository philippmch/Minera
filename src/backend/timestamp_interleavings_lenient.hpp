#pragma once

namespace minera {

// While one lives on this thread, discover_timestamp_interleavings leaves out
// a row whose elapsed time does not fit in int64 nanoseconds (one from a
// case's start marker at 1677 to an event after 1970, say) instead of failing
// the whole run as pm4py does. The everyday Relate logs tool asks for it
// (round KT); the reference default is unchanged.
class SkipOverflowingInterleavings {
 public:
  SkipOverflowingInterleavings();
  ~SkipOverflowingInterleavings();
  SkipOverflowingInterleavings(const SkipOverflowingInterleavings&) = delete;
  SkipOverflowingInterleavings& operator=(const SkipOverflowingInterleavings&) = delete;

 private:
  bool previous_;
};

}  // namespace minera
