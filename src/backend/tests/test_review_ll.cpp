// Round LL: European CSV exports, object-type relations and case groups.
//
// - A CSV not separated by commas whose extra column writes numbers with a
//   decimal comma ("20.000,00", "9,6") holds numbers: the cells read as
//   pandas' numbers ("20000.00") and the column as floats, so amounts can be
//   ranged, summed and grouped by value. Mixed or comma-separated files keep
//   their text.
// - The object-type relations ("otg") of a log of 27,000 events and 11,000
//   objects took 12 s: each event copied every object seen so far to tell
//   descendants. The counts stay as they were.
// - Profile clustering with skip_identifiers (the app's grouping) leaves out
//   a numeric column some cases lack, naming it, instead of failing and
//   sending the log back to activities only.

#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/ocel.hpp"

#include <algorithm>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

EventLog csv_upload(const std::string& text, char delimiter, const std::string& case_column = "Fall") {
  std::istringstream csv(text);
  CsvImportOptions import;
  import.case_id_column = case_column;
  import.activity_column = "Aktivität";
  import.timestamp_column = "Zeit";
  import.delimiter = delimiter;
  return import_csv_event_log(csv, import);
}

std::string event_value(const EventLog& log, std::size_t trace, std::size_t event, const std::string& key) {
  for (const auto& attribute : log.traces.at(trace).events.at(event).attributes)
    if (attribute.key == key) return attribute.value;
  return "<none>";
}

const DataFrameColumn* column(const EventLog& log, const std::string& key) {
  if (!log.dataframe_columns) return nullptr;
  for (const auto& entry : log.dataframe_columns->columns)
    if (entry.key == key) return &entry;
  return nullptr;
}

void decimal_commas() {
  const auto log = csv_upload(
      "Fall;Aktivität;Zeit;Betrag;Wert;Gemischt;Code\n"
      "1;Antrag;01.03.2024 08:00:00;20.000,00;9,6;1.5;7,1\n"
      "1;Prüfung;01.03.2024 09:00:00;1.234,5;;2,5;A1\n"
      "2;Antrag;02.03.2024 08:00:00;-250;12;3;7,2\n"
      "2;Prüfung;02.03.2024 10:00:00;1 234 567,25;NA;4;7,3\n",
      ';');
  check(event_value(log, 0, 0, "Betrag") == "20000.00", "thousands dots and a decimal comma: " + event_value(log, 0, 0, "Betrag"));
  check(event_value(log, 0, 1, "Betrag") == "1234.5", "one group: " + event_value(log, 0, 1, "Betrag"));
  check(event_value(log, 1, 0, "Betrag") == "-250", "a whole number keeps its text");
  check(event_value(log, 1, 1, "Betrag") == "1234567.25", "space-grouped thousands: " + event_value(log, 1, 1, "Betrag"));
  check(event_value(log, 0, 0, "Wert") == "9.6", "a lab value: " + event_value(log, 0, 0, "Wert"));
  check(event_value(log, 0, 1, "Wert") == "<none>", "a blank cell stays missing");
  const auto* amount = column(log, "Betrag");
  check(amount && amount->type == DataFrameColumnType::kFloat64, "the amount column reads as floats");
  const auto* value = column(log, "Wert");
  check(value && value->type == DataFrameColumnType::kFloat64, "a gapped decimal-comma column reads as floats");
  // A column mixing a decimal point and a decimal comma, or with text, is left alone.
  check(event_value(log, 0, 0, "Gemischt") == "1.5" && event_value(log, 0, 1, "Gemischt") == "2,5", "a mixed column keeps its text");
  check(event_value(log, 0, 0, "Code") == "7,1" && event_value(log, 0, 1, "Code") == "A1", "a text column keeps its text");
  check(column(log, "Code") && column(log, "Code")->type == DataFrameColumnType::kString, "a text column stays text");

  // A comma-separated file keeps a quoted "1,5" as written (it may list two numbers).
  const auto comma = csv_upload(
      "Fall,Aktivität,Zeit,Liste\n"
      "1,A,2024-03-01 08:00:00,\"1,5\"\n"
      "1,B,2024-03-01 09:00:00,\"2,5\"\n",
      ',');
  check(event_value(comma, 0, 0, "Liste") == "1,5", "a comma-separated file keeps its text");

  // A case: column too.
  const auto cases = csv_upload(
      "Fall;Aktivität;Zeit;case:Menge\n"
      "1;A;01.03.2024 08:00:00;2,5\n"
      "1;B;01.03.2024 09:00:00;2,5\n"
      "2;A;02.03.2024 08:00:00;10\n",
      ';');
  const auto* menge = cases.traces.at(0).attribute("Menge");
  check(menge && *menge == "2.5", "a case column with a decimal comma: " + (menge ? *menge : std::string("<none>")));
}

void object_type_relations() {
  // Order o1 with items i1, i2; i3 joins o1 later (a descendant of o1 and of
  // i1/i2, which are already alive); package p1 is born when i1 and i2 end.
  const std::string json = R"({
    "ocel:global-event": {}, "ocel:global-object": {},
    "ocel:global-log": {"ocel:attribute-names": [], "ocel:object-types": ["order", "item", "package"], "ocel:version": "1.0", "ocel:ordering": "timestamp"},
    "ocel:events": {
      "e1": {"ocel:activity": "place", "ocel:timestamp": "2024-01-01T08:00:00", "ocel:omap": ["o1", "i1", "i2"], "ocel:vmap": {}},
      "e2": {"ocel:activity": "add", "ocel:timestamp": "2024-01-01T09:00:00", "ocel:omap": ["o1", "i3"], "ocel:vmap": {}},
      "e3": {"ocel:activity": "pack", "ocel:timestamp": "2024-01-01T10:00:00", "ocel:omap": ["i1", "i2", "p1"], "ocel:vmap": {}},
      "e4": {"ocel:activity": "ship", "ocel:timestamp": "2024-01-01T11:00:00", "ocel:omap": ["p1", "i3"], "ocel:vmap": {}}
    },
    "ocel:objects": {
      "o1": {"ocel:type": "order", "ocel:ovmap": {}}, "i1": {"ocel:type": "item", "ocel:ovmap": {}},
      "i2": {"ocel:type": "item", "ocel:ovmap": {}}, "i3": {"ocel:type": "item", "ocel:ovmap": {}},
      "p1": {"ocel:type": "package", "ocel:ovmap": {}}
    }
  })";
  const auto graph = discover_otg_classic(parse_ocel_json(json));
  const auto count = [&](const std::string& source, const std::string& relation, const std::string& target) {
    for (const auto& edge : graph.edges)
      if (edge.source_type == source && edge.relation == relation && edge.target_type == target) return edge.frequency;
    return std::size_t{0};
  };
  // e2: o1 (seen) -> i3 (new); e3: i1, i2 (seen) -> p1 (new); e4: p1 (seen) and i3 (seen): none.
  check(count("order", "object_descendants", "item") == 1, "order -> item descendant");
  check(count("item", "object_descendants", "package") == 2, "item -> package descendants");
  check(count("package", "object_descendants", "item") == 0, "no descendant between two objects seen before");
  std::size_t descendants = 0;
  for (const auto& edge : graph.edges)
    if (edge.relation == "object_descendants") descendants += edge.frequency;
  check(descendants == 3, "three descendant pairs in all");
}

void clustering_leaves_out_gapped_numbers() {
  // Thirty cases; a numeric "Score" that ten cases never carry, and a path
  // that splits them in two.
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp,Score\n";
  for (int t = 0; t < 30; ++t)
    for (int e = 0; e < 3; ++e) {
      csv << "c" << t << ',' << (e == 0 ? "A" : e == 2 ? "D" : t % 2 ? "C" : "B") << ",2024-01-01 0" << e << ":00:00,";
      if (t % 3) csv << (t % 4) * 10;
      csv << '\n';
    }
  std::istringstream input(csv.str());
  CsvImportOptions import;
  import.case_id_column = "case:concept:name";
  import.activity_column = "concept:name";
  import.timestamp_column = "time:timestamp";
  const auto log = import_csv_event_log(input, import);
  ProfileClusteringOptions options;
  options.cluster_count = 2;
  options.scale_numeric = true;
  ReferenceProfileClusteringOptions kmeans;
  kmeans.cluster_count = 2;
  bool refused = false;
  try {
    (void)reference_profile_clustering_result(log, options, kmeans);
  } catch (const std::invalid_argument&) {
    refused = true;
  }
  check(refused, "the reference refuses features with gaps");
  options.skip_identifiers = true;
  const auto result = reference_profile_clustering_result(log, options, kmeans);
  check(std::none_of(result.feature_names.begin(), result.feature_names.end(),
                     [](const std::string& name) { return name == "event:Score"; }),
        "the gapped score is left out");
  check(std::any_of(result.feature_names.begin(), result.feature_names.end(),
                    [](const std::string& name) { return name == "event:concept:name@B"; }),
        "the activities stay features");
  check(result.diagnostics.message.find("; columns with gaps left out: Score") != std::string::npos,
        "the message names the gapped column: " + result.diagnostics.message);
  check(result.clusters.size() == 2, "two groups");
}

}  // namespace

int main() {
  decimal_commas();
  object_type_relations();
  clustering_leaves_out_gapped_numbers();
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LL checks passed\n";
  return 0;
}
