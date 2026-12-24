// Round LM-C150: case ids and activities as the file writes them.
//
// pm4py reads a column of numbers as numbers: the order "0000004711" is the
// case "4711", the step "0100" is "100", and a blank cell makes ids "4711.0".
// A CsvIdsAsWrittenScope (the app's open sends csv_ids_as_written=true) keeps
// both columns as text; without one the import keeps pm4py's behaviour.

#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_ids_as_written.hpp"

#include <iostream>
#include <optional>
#include <sstream>
#include <string>

using namespace minera;

namespace {

int failures = 0;

// The cases of a file with their activities: "0011:0100,0200 0012:0100".
std::string read(const std::string& rows, bool as_written) {
  std::istringstream input("case_id,activity,timestamp\n" + rows);
  std::optional<CsvIdsAsWrittenScope> scope;
  if (as_written) scope.emplace();
  const auto data = import_csv_event_data(input);
  std::string text;
  for (const auto& trace : data.log.traces) {
    text += (text.empty() ? "" : " ") + trace.case_id + ":";
    for (std::size_t i = 0; i < trace.events.size(); ++i) text += (i ? "," : "") + trace.events[i].activity;
  }
  return text;
}

void check(const std::string& rows, const std::string& reference, const std::string& written, const std::string& what) {
  for (const bool as_written : {false, true}) {
    const auto got = read(rows, as_written);
    const auto& expected = as_written ? written : reference;
    if (got == expected) continue;
    ++failures;
    std::cerr << "FAIL: " << what << (as_written ? " as written: " : ": ") << got << " instead of " << expected << '\n';
  }
}

}  // namespace

int main() {
  const std::string a = ",2024-01-01 09:00:00\n", b = ",2024-01-02 09:00:00\n", c = ",2024-01-03 09:00:00\n";
  check("0000004711,0100" + a + "0000004711,0200" + b + "0000004712,0100" + a,
        "4711:100,200 4712:100", "0000004711:0100,0200 0000004712:0100", "leading zeros");
  check("4711,Order" + a + ",Order" + a + "4711,Ship" + b, "4711.0:Order,Ship", "4711:Order,Ship", "a blank id");
  // Two spellings of one number are one case either way, under the fuller one.
  check("4711,Order" + a + "0000004711,Ship" + b + " 4711.0 ,Pay" + c,
        "4711.0:Order,Ship,Pay", "0000004711:Order,Ship,Pay", "one id in three spellings");
  check("7,1.1" + a + "7,1.10" + b + "7,1.0" + c, "7:1.1,1.1,1.0", "7:1.1,1.10,1.0", "numbered steps");
  check("90071992547409931,A" + a + "90071992547409932,A" + a + ",A" + a,
        "9.007199254740994e+16:A,A", "90071992547409931:A 90071992547409932:A", "ids of 17 digits beside a blank one");
  check("1e5,A" + a + "2e5,A" + a, "100000.0:A 200000.0:A", "1e5:A 2e5:A", "ids with an e");
  check("000,A" + a + "001,A" + a, "0:A 1:A", "000:A 001:A", "zero");
  // Texts and plain numbers read alike.
  check("c1,A" + a + "NA,A" + a, "c1:A", "c1:A", "text");
  check("12,3" + a + "13,4" + a, "12:3 13:4", "12:3 13:4", "plain numbers");
  if (failures == 0) std::cout << "review LM-C150 tests passed\n";
  return failures == 0 ? 0 : 1;
}
