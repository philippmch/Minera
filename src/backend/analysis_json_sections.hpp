#pragma once

#include <cstddef>
#include <future>
#include <memory>
#include <string>

namespace minera {
struct EventLog;
}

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

// Round NB: the answer's "event_attributes" and "case_attributes" fields
// (every value of every column is counted: a second of an 864,295-event
// answer), which need the log alone. The server counts them on a thread of
// its own while the log is mined; analysis_json of that log on this thread
// then takes the text from `text`, once, instead of counting.
std::string analysis_attribute_lists(const EventLog& log);

class AnalysisAttributeListsAhead {
 public:
  AnalysisAttributeListsAhead(const EventLog& log, std::future<std::string>& text);
  ~AnalysisAttributeListsAhead();
  AnalysisAttributeListsAhead(const AnalysisAttributeListsAhead&) = delete;
  AnalysisAttributeListsAhead& operator=(const AnalysisAttributeListsAhead&) = delete;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace minera::detail
