// Round MM: another number of groups on the same log.
//
// The Clustering view reads every case into a table of features (seconds on
// 150,000 cases) and groups its rows; asking for another number of groups,
// another seed or stop rule now takes the table of the last request
// (ProfileFeatureCache). The answer is the one worked out from the start, and
// any option the table depends on has it read again.
//
// "Find batches" frames the columns it reads (activity, resource, times)
// instead of every column of the log, and numbers the events' tuples without
// printing them: the batches are those of the log without its other columns.

#include "minera/batches.hpp"
#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/json_export.hpp"

#include <functional>
#include <iostream>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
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

EventLog orders() {
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp,Amount,Team,Number,Late\n";
  for (int t = 0; t < 60; ++t)
    for (int e = 0; e < 3 + t % 3; ++e)
      csv << 1000 + t << ',' << (e == 0 ? "Create" : e == 1 ? (t % 2 ? "Check" : "Skip") : e == 2 ? "Pay" : "Remind")
          << ",2024-01-" << (t % 28 < 9 ? "0" : "") << 1 + t % 28 << " 0" << e << ":00:00," << (t % 4) * 250 << ','
          << (t % 5 ? "North" : "South") << ',' << 7 * t << ',' << (t % 7 ? "3" : "") << '\n';
  std::istringstream input(csv.str());
  CsvImportOptions import;
  import.case_id_column = "case:concept:name";
  import.activity_column = "concept:name";
  import.timestamp_column = "time:timestamp";
  return import_csv_event_log(input, import);
}

std::string refusal(const std::function<void()>& call) {
  try {
    call();
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return "";
}

void another_number_of_groups_takes_the_table() {
  const auto log = orders();
  ProfileClusteringOptions options;
  options.scale_numeric = true;
  options.skip_identifiers = true;
  ProfileFeatureCache cache;
  const ProfileClusteringFeatures* table = nullptr;
  for (const std::size_t groups : {3, 2, 5, 3}) {
    for (const std::uint32_t seed : {0U, 7U}) {
      ReferenceProfileClusteringOptions kmeans;
      kmeans.cluster_count = groups;
      kmeans.seed = seed;
      const auto plain = reference_profile_clustering_result(log, options, kmeans);
      const auto kept = reference_profile_clustering_result(log, options, kmeans, cache);
      check(profile_clustering_json(kept) == profile_clustering_json(plain),
            std::to_string(groups) + " groups, seed " + std::to_string(seed) + ": the same answer");
      check(cache.features != nullptr, "the table is kept");
      if (table) check(cache.features.get() == table, "and taken again");
      table = cache.features.get();
    }
  }
}

void an_option_of_the_table_reads_it_again() {
  const auto log = orders();
  ReferenceProfileClusteringOptions kmeans;
  ProfileFeatureCache cache;
  std::vector<ProfileClusteringOptions> asked(9);
  asked[1].scale_numeric = true;
  asked[2].skip_identifiers = true;
  asked[3].include_activity_representation = false;
  asked[4].include_succession_representation = false;
  asked[5].event_string_attributes = {"Team"};
  asked[6].event_numeric_attributes = {"Amount"};
  // One list's name must not read as another list's.
  asked[7].event_numeric_attributes = {"Amount", "Number"};
  asked[8].activity_attribute = "Team";
  for (std::size_t at = 0; at < asked.size(); ++at) {
    std::string plain, kept;
    const auto plain_error = refusal([&] {
      plain = profile_clustering_json(reference_profile_clustering_result(log, asked[at], kmeans));
    });
    const auto kept_error = refusal([&] {
      kept = profile_clustering_json(reference_profile_clustering_result(log, asked[at], kmeans, cache));
    });
    check(plain == kept && plain_error == kept_error, "options " + std::to_string(at) + ": the same answer or refusal");
  }
}

// Round NF: what is left of reading the table goes to whoever takes it, to be
// freed later, also after the log and the cache are gone.
void leftovers_are_handed_over() {
  ProfileClusteringOptions options;
  options.skip_identifiers = true;
  ReferenceProfileClusteringOptions kmeans;
  std::vector<std::shared_ptr<void>> leftovers;
  {
    const auto log = orders();
    ProfileFeatureCache cache;
    cache.let_go = [&](std::shared_ptr<void> leftover) { leftovers.push_back(std::move(leftover)); };
    const auto kept = reference_profile_clustering_result(log, options, kmeans, cache);
    check(profile_clustering_json(kept) == profile_clustering_json(reference_profile_clustering_result(log, options, kmeans)),
          "the same answer with the leftovers handed over");
    check(leftovers.size() == 2, "the log's frame and the rows read are handed over");
    kmeans.cluster_count = 2;
    (void)reference_profile_clustering_result(log, options, kmeans, cache);
    check(leftovers.size() == 2, "a kept table leaves nothing");
  }
  for (const auto& leftover : leftovers) check(leftover != nullptr && leftover.use_count() == 1, "nobody else holds them");
  leftovers.clear();
}

void bounds_hold_on_a_kept_table() {
  const auto log = orders();
  ProfileClusteringOptions options;
  options.skip_identifiers = true;
  ReferenceProfileClusteringOptions kmeans;
  ProfileFeatureCache cache;
  (void)reference_profile_clustering_result(log, options, kmeans, cache);
  auto few = options;
  few.max_features = 3;
  const auto refused = refusal([&] { (void)reference_profile_clustering_result(log, few, kmeans); });
  check(refused.find("feature bound") != std::string::npos, "too many features are refused: " + refused);
  check(refusal([&] { (void)reference_profile_clustering_result(log, few, kmeans, cache); }) == refused,
        "on a kept table too");
  // The bound counts the features read, also those left out afterwards.
  few.max_features = cache.features->extracted - 1;
  check(refusal([&] { (void)reference_profile_clustering_result(log, few, kmeans, cache); }) == refused,
        "the columns left out count");
  few.max_features = cache.features->extracted;
  check(refusal([&] { (void)reference_profile_clustering_result(log, few, kmeans, cache); }).empty(), "at the bound");
  kmeans.cluster_count = 61;
  check(refusal([&] { (void)reference_profile_clustering_result(log, options, kmeans, cache); }).find("fewer traces") !=
            std::string::npos,
        "more groups than cases");
}

// Twelve clerks' decisions on forms: runs a minute apart, every other column
// typed another way, resources that are numbers with gaps, repeated rows.
std::string forms(bool wide) {
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp,org:resource";
  if (wide) csv << ",Amount,Note,Paid,case:Office,Due";
  csv << '\n';
  for (int t = 0; t < 120; ++t)
    for (int e = 0; e < 3; ++e) {
      const int minute = (t * (e + 1)) % 60, day = 1 + t / 10;
      std::ostringstream row;
      row << 'F' << t << ',' << (e == 0 ? "File" : e == 1 ? "Decide" : "Send") << ",2024-02-" << (day < 10 ? "0" : "")
          << day << " 1" << e << ':' << (minute < 10 ? "0" : "") << minute << ":00,";
      if (t % 9) row << 560 + (t / 20 + e) % 4;
      if (wide)
        row << ',' << t % 7 << ".5," << (t % 4 ? "ok" : "") << ',' << (t % 2 ? "True" : "False") << ",O" << t % 3
            << ",2024-03-01";
      row << '\n';
      csv << row.str();
      if (t % 17 == 0) csv << row.str();
    }
  return csv.str();
}

void batches_read_their_own_columns() {
  const auto log = [](bool wide) {
    std::istringstream input(forms(wide));
    CsvImportOptions import;
    import.case_id_column = "case:concept:name";
    import.activity_column = "concept:name";
    import.timestamp_column = "time:timestamp";
    import.resource_column = "org:resource";
    return import_csv_event_log(input, import);
  };
  const auto wide = log(true), narrow = log(false);
  for (const bool ordered : {false, true})
    for (const char* resource : {"org:resource", "resource"}) {
      BatchDiscoveryOptions options;
      options.time_ordered = ordered;
      options.resource_attribute = resource;
      options.merge_distance_seconds = 180;
      const auto found = discover_batches(wide, options);
      const auto name = std::string(resource) + (ordered ? ", in time order" : "");
      check(batch_discovery_json(found) == batch_discovery_json(discover_batches(narrow, options)),
            "the same batches without the other columns: " + name);
      check(!found.groups.empty(), "there are batches: " + name);
      bool number = false;
      for (const auto& group : found.groups) {
        number = number || group.resource == "561.0";
        for (const auto& batch : group.batches)
          for (std::size_t a = 0; a < batch.events.size(); ++a)
            for (std::size_t b = a + 1; b < batch.events.size(); ++b)
              check(batch.events[a].case_id != batch.events[b].case_id || batch.events[a].start != batch.events[b].start ||
                        batch.events[a].complete != batch.events[b].complete,
                    "a repeated row counts once: " + name);
      }
      check(number, "a resource number beside gaps reads as the column does: " + name);
    }
  BatchDiscoveryOptions options;
  options.resource_attribute = "case:Office";
  check(!discover_batches(wide, options).groups.empty(), "a case column names the resource");
  options.resource_attribute = "Nobody";
  check(!refusal([&] { (void)discover_batches(wide, options); }).empty(), "a column the log lacks is refused");
}

}  // namespace

int main() {
  another_number_of_groups_takes_the_table();
  an_option_of_the_table_reads_it_again();
  leftovers_are_handed_over();
  bounds_hold_on_a_kept_table();
  batches_read_their_own_columns();
  if (failures) return 1;
  std::cout << "minera_review_mm_tests passed\n";
}
