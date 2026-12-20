// Round LM-C12: the app's XES download names who did each step.
//
// A CSV log's download wrote its case, activity and timestamp under the
// standard XES keys but its resource and lifecycle columns under their CSV
// names ("Resource", "Status"), as pm4py does; ProM, Disco and pm4py's own
// organizational views look for org:resource and lifecycle:transition, so the
// people and the start/complete steps were lost on the way. The app's download
// asks for standard_role_keys; the default stays pm4py's.

#include "minera/csv_event_log_importer.hpp"
#include "minera/xes_export.hpp"

#include <iostream>
#include <sstream>
#include <string>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

std::size_t count(const std::string& text, const std::string& part) {
  std::size_t found = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + 1)) ++found;
  return found;
}

EventLog read(const std::string& csv, bool lifecycle) {
  std::istringstream input(csv);
  CsvImportOptions options;
  options.case_id_column = "Case ID";
  options.activity_column = "Activity";
  options.timestamp_column = "Time";
  options.resource_column = "Resource";
  options.lifecycle_column = lifecycle ? "Status" : "lifecycle";
  return import_csv_event_log(input, options);
}

}  // namespace

int main() {
  const std::string csv =
      "Case ID,Activity,Resource,Status,Time,Amount\n"
      "C1,Approve,Anna,start,2024-04-18 08:00:00+02:00,10\n"
      "C1,Approve,Anna,complete,2024-04-18 09:00:00+02:00,10\n"
      "C1,Ship,Ben,complete,2024-04-19 10:00:00+02:00,10\n";
  const auto log = read(csv, true);

  XesExportOptions pm4py;
  pm4py.standard_keys = true;
  const auto plain = serialize_xes(log, pm4py);
  check(count(plain, "key=\"Resource\" value=\"Anna\"") == 2, "pm4py's download keeps the CSV name: " + plain);
  check(plain.find("org:resource") == std::string::npos, "and writes no org:resource");

  XesExportOptions app = pm4py;
  app.standard_role_keys = true;
  const auto named = serialize_xes(log, app);
  check(count(named, "<string key=\"org:resource\" value=\"Anna\"/>") == 2, "the app's download: org:resource: " + named);
  check(count(named, "<string key=\"org:resource\" value=\"Ben\"/>") == 1, "every event's resource");
  check(count(named, "<string key=\"lifecycle:transition\" value=\"start\"/>") == 1, "lifecycle:transition: " + named);
  check(named.find("key=\"Resource\"") == std::string::npos && named.find("key=\"Status\"") == std::string::npos,
        "the CSV names are not written a second time");
  check(count(named, "key=\"Amount\"") == 3, "other columns keep their names");
  check(count(named, "<string key=\"concept:name\" value=\"Approve\"/>") == 2, "activity under concept:name");

  // A column already named org:resource beside the chosen one is overwritten, as for the activity.
  const std::string clash =
      "Case ID,Activity,Resource,org:resource,Time\n"
      "C1,Approve,Anna,ignored,2024-04-18 08:00:00\n";
  const auto clashing = serialize_xes(read(clash, false), app);
  check(count(clashing, "key=\"org:resource\"") == 1 && clashing.find("ignored") == std::string::npos,
        "the chosen resource wins its key: " + clashing);
  // No resource chosen: an org:resource column stays as it is.
  std::istringstream bare_input("Case ID,Activity,org:resource,Time\nC1,A,Kim,2024-04-18 08:00:00\n");
  CsvImportOptions bare;
  bare.case_id_column = "Case ID";
  bare.activity_column = "Activity";
  bare.timestamp_column = "Time";
  bare.resource_column = "nobody";
  const auto kept = serialize_xes(import_csv_event_log(bare_input, bare), app);
  check(count(kept, "key=\"org:resource\" value=\"Kim\"") == 1, "a log without a chosen resource keeps its column: " + kept);

  if (failures) return 1;
  std::cout << "minera_review_lmc12_tests: all passed\n";
  return 0;
}
