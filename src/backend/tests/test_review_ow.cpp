#undef NDEBUG
// Round OW: the cases that several threads found in their parts of a table are
// brought together, and put in the order of their ids, on several threads.
// The log is the one a single thread reads.

#include "minera/csv_event_log_importer.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <map>
#include <random>
#include <sstream>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

void set_threads(const char* threads) {
#ifdef _WIN32
  _putenv_s("MINERA_READ_THREADS", threads);
#else
  setenv("MINERA_READ_THREADS", threads, 1);
#endif
}

// Each id has a row in every one of `rounds` passes over the ids, so its rows
// lie in different parts of the file.
void compare(const std::string& what, const std::vector<std::string>& ids, int rounds) {
  std::string text = "case_id,activity,timestamp\n";
  std::map<std::string, std::vector<std::string>> expected;  // by bytes, as the log's order
  for (int round = 0; round < rounds; ++round)
    for (std::size_t at = 0; at < ids.size(); ++at) {
      const std::string activity = "step " + std::to_string((at + static_cast<std::size_t>(round)) % 7);
      text += ids[at] + "," + activity + ",2024-03-1" + std::to_string(round) + " 08:00:00\n";
      expected[ids[at]].push_back(activity);
    }
  for (const char* threads : {"1", "3", "4", "7"}) {
    const std::string label = what + ", " + threads + " threads";
    set_threads(threads);
    std::istringstream input(text);
    minera::CsvImportOptions options;
    options.case_id_column = "case_id";
    options.activity_column = "activity";
    options.timestamp_column = "timestamp";
    const auto log = minera::import_csv_event_data(input, options).log;
    check(log.traces.size() == expected.size(), label + ": the number of cases");
    if (log.traces.size() != expected.size()) continue;
    std::size_t at = 0, wrong_ids = 0, wrong_steps = 0;
    for (const auto& [id, steps] : expected) {
      const auto& trace = log.traces[at++];
      if (trace.case_id != id) ++wrong_ids;
      std::vector<std::string> own;
      for (const auto& event : trace.events) own.push_back(event.activity);
      if (own != steps) ++wrong_steps;
    }
    check(wrong_ids == 0, label + ": " + std::to_string(wrong_ids) + " cases out of order");
    check(wrong_steps == 0, label + ": " + std::to_string(wrong_steps) + " cases with other steps");
  }
}

}  // namespace

int main() {
  std::mt19937 random(7);
  const auto mixed = [&](std::vector<std::string> ids) {
    for (std::size_t at = ids.size(); at > 1; --at) std::swap(ids[at - 1], ids[random() % at]);
    return ids;
  };
  std::vector<std::string> ids;
  // Alike at their beginning, some the beginning of others, of any length.
  for (int at = 0; at < 20000; ++at) {
    ids.push_back("CASE-" + std::to_string(at));
    ids.push_back("CASE-" + std::to_string(at) + "-reopened-by-the-customer");
  }
  compare("ids that begin alike", mixed(ids), 2);
  std::sort(ids.begin(), ids.end());
  compare("ids in order", ids, 2);

  // Told apart only after more than eight bytes, and bytes above 0x7f.
  ids.clear();
  for (int at = 0; at < 20000; ++at) {
    ids.push_back((at % 2 ? "M\xC3\xBCnchen-branch-" : "Mainz-branch-") + std::to_string(at));
    ids.push_back((at % 3 ? "\xC3\x84mter/" : "Zoll/") + std::to_string(at));
  }
  compare("ids of two offices", mixed(ids), 2);

  ids = {"b", "a", "ab", "a b", "abcdefghi", "abcdefgh", "abcdefghij"};
  compare("a few cases", ids, 3);
  compare("one case", {"only"}, 3);

  if (failures == 0) std::cout << "all passed\n";
  return failures == 0 ? 0 : 1;
}
