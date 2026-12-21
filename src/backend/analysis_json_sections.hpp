#pragma once

#include <cstddef>

namespace minera::detail {

// Round ME: analysis_json writes its slowest sections (the models' token
// replay results, Declare's rules and per-case results) on threads of their
// own once the log holds at least this many events, and splices them in
// place; the bytes are those it writes in one pass. While an instance lives
// on a thread, analysis_json on that thread uses `min_events` instead (0:
// always; tests compare both ways).
class AnalysisJsonSectionsBeside {
 public:
  explicit AnalysisJsonSectionsBeside(std::size_t min_events);
  ~AnalysisJsonSectionsBeside();
  AnalysisJsonSectionsBeside(const AnalysisJsonSectionsBeside&) = delete;
  AnalysisJsonSectionsBeside& operator=(const AnalysisJsonSectionsBeside&) = delete;

  static constexpr std::size_t kDefaultMinEvents = 50000;
  static constexpr std::size_t kNever = static_cast<std::size_t>(-1);

 private:
  std::size_t previous_;
};

}  // namespace minera::detail
