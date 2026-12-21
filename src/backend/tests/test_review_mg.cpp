// Round MG: the views a big log opens on answer sooner, the same answer.
//
// - Case profiles (log_to_features, TRACE_BASED and EVENT_BASED) type each
//   event column in one pass over a table of where each event keeps it, read
//   a single-key numeric cell in place, and keep each case's successions
//   between the naming and the row pass; the reference profile clustering
//   runs k-means' distances on threads. On random logs read from XES (as a
//   log and as an uploaded frame) and from CSV, with numbers, texts, flags,
//   dates, mixed and missing cells, non-ASCII and unreadable UTF-8 text, the
//   features and the clusters (or the error) are pinned from the round
//   before's build (made with -DMG_PRINT_PINS against its libminera_core.a).
// - reference_kmeans_labels on random rows (ties, repeated rows, more rows
//   than one thread's part) is pinned the same way.
// - The temporal profile discovery walks a big log's traces in parts on
//   threads: every trace its own part gives the profile of one pass, with
//   and without a cancellation poll, on logs and uploaded frames; also pinned.
// - detail::ExactMoments::merge: the moments of two halves merged are those
//   of one accumulator given every value.

#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/log_to_features.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/temporal_profile_json.hpp"
#include "minera/xes_event_log_importer.hpp"

#ifndef MG_PRINT_PINS
#include "../exact_stdev.hpp"
#include "../temporal_conformance_detail.hpp"
#endif

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <limits>
#include <memory>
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

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::uint64_t fnv1a(const std::string& text) {
  std::uint64_t hash = 1469598103934665603ull;
  for (const unsigned char c : text) {
    hash ^= c;
    hash *= 1099511628211ull;
  }
  return hash;
}

// Numbers as exact text: the same on every platform (no "%a"; MSVC spells
// a NaN "-nan(ind)").
std::string number(double value) {
  if (std::isnan(value)) return "nan";
  if (std::isinf(value)) return value < 0 ? "-inf" : "inf";
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.17g", value);
  return buffer;
}

std::string two_digits(unsigned value) {
  return (value < 10 ? "0" : "") + std::to_string(value);
}

std::string date_text(unsigned second, bool xes) {
  return "2020-01-" + two_digits(1 + second / 86400 % 28) + (xes ? 'T' : ' ') + two_digits(second / 3600 % 24) + ':' +
         two_digits(second / 60 % 60) + ':' + two_digits(second % 60) + (xes ? ".000+00:00" : "");
}

template <typename F>
std::string or_error(const F& make) {
  try {
    return make();
  } catch (const std::exception& error) {
    return std::string("error ") + error.what();
  }
}

const char* const kChannels[] = {"web", "phone", "caf\xc3\xa9", "mail", "x"};

// A random log as XES text (traces of up to `shortest_longest` + 0..7
// events). `odd` adds mixed cells (a number among texts; a text among the
// numbers of every fifth seed), missing cells and a date column.
std::string random_xes(std::uint64_t seed, bool odd, std::uint32_t traces = 0, std::uint32_t shortest_longest = 1) {
  Lcg rng{seed * 7919 + 23};
  const auto alphabet = 2 + rng.next(5);
  const auto count = traces ? traces : 2 + rng.next(30);
  const auto longest = shortest_longest + rng.next(8);
  std::ostringstream xes;
  xes << "<?xml version=\"1.0\"?><log>";
  unsigned second = 0;
  for (std::uint32_t t = 0; t < count; ++t) {
    xes << "<trace><string key=\"concept:name\" value=\"c" << t << "\"/>";
    if (rng.next(4) != 0) xes << "<string key=\"channel\" value=\"" << kChannels[rng.next(4)] << "\"/>";
    if (!odd || rng.next(5) != 0) xes << "<int key=\"budget\" value=\"" << rng.next(9) * 100 << "\"/>";
    const auto length = 1 + rng.next(longest);
    for (std::uint32_t e = 0; e < length; ++e) {
      second += rng.next(5) == 0 ? rng.next(200000) : rng.next(4000);
      const auto activity = std::string(1, static_cast<char>('a' + rng.next(alphabet)));
      const auto quirk = odd ? rng.next(20) : 99;
      xes << "<event><string key=\"concept:name\" value=\"" << activity << "\"/>";
      xes << "<date key=\"time:timestamp\" value=\"" << date_text(second, true) << "\"/>";
      if (rng.next(3) != 0) xes << "<string key=\"org:resource\" value=\"R" << rng.next(4) << "\"/>";
      if (quirk == 0 && seed % 5 == 0) xes << "<string key=\"amount\" value=\"n/a\"/>";
      else if (quirk == 1) xes << "<int key=\"amount\" value=\"" << rng.next(50) << "\"/>";
      else if (quirk != 2) xes << "<float key=\"amount\" value=\"" << rng.next(1000) << '.' << rng.next(100) << "\"/>";
      if (rng.next(2) == 0) xes << "<boolean key=\"urgent\" value=\"" << (rng.next(2) ? "true" : "false") << "\"/>";
      if (quirk == 3) xes << "<int key=\"kind\" value=\"7\"/>";
      else if (rng.next(3) != 0) xes << "<string key=\"kind\" value=\"k" << rng.next(3) << "\"/>";
      if (odd && rng.next(3) == 0) xes << "<date key=\"due\" value=\"" << date_text(second + 86400, true) << "\"/>";
      if (quirk == 4) xes << "<string key=\"due\" value=\"later\"/>";
      xes << "</event>";
    }
    xes << "</trace>";
  }
  xes << "</log>";
  return xes.str();
}

minera::EventLog xes_log(const std::string& text) {
  std::istringstream in(text);
  return minera::import_xes_event_log(in, minera::XesImportOptions{});
}

minera::EventLog xes_upload(const std::string& text) {
  std::istringstream in(text);
  auto log = minera::import_xes_dataframe_log(in);
  log.dataframe_columns = std::make_shared<minera::DataFrameColumns>(minera::xes_dataframe_columns(log));
  return log;
}

// A random CSV upload: numbers, texts, blank cells, a column of numbers with a
// text among them, and (`bad_text`) a byte that is no UTF-8.
minera::EventLog csv_upload(std::uint64_t seed, bool bad_text) {
  Lcg rng{seed * 104729 + 5};
  const auto alphabet = 2 + rng.next(5);
  const auto count = 2 + rng.next(25);
  std::ostringstream csv;
  csv << "case,activity,timestamp,resource,amount,category,note,score\n";
  unsigned second = 0;
  for (std::uint32_t t = 0; t < count; ++t) {
    const auto length = 1 + rng.next(7);
    for (std::uint32_t e = 0; e < length; ++e) {
      second += rng.next(3000) + 1;
      csv << "c" << t << ',' << static_cast<char>('a' + rng.next(alphabet)) << ',' << date_text(second, false) << ",R"
          << rng.next(3) << ',';
      if (rng.next(6) != 0) csv << rng.next(500) << '.' << rng.next(10);
      csv << ',' << kChannels[rng.next(5)] << ',';
      if (bad_text && rng.next(7) == 0) csv << "bad\xff";
      else if (rng.next(4) != 0) csv << "n" << rng.next(3);
      csv << ',' << (seed % 3 == 0 && rng.next(15) == 0 ? std::string("high") : std::to_string(rng.next(5))) << '\n';
    }
  }
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  std::istringstream in(csv.str());
  return minera::import_csv_event_log(in, options);
}

std::string attribute_text(const minera::EventAttribute& value) {
  return std::string(value.key) + '=' + value.value + '/' + std::to_string(static_cast<int>(value.kind)) +
         (value.is_null ? "/null" : "");
}

std::string features_text(const minera::LogToFeaturesResult& result) {
  std::string text = std::to_string(static_cast<int>(result.variant)) + '\n';
  for (const auto& name : result.feature_names) text += name + '|';
  text += '\n';
  for (const auto& id : result.case_ids) text += id + '|';
  text += '\n';
  for (const auto& trace : result.event_rows) {
    for (const auto& row : trace) {
      for (const auto value : row) text += number(value) + ',';
      text += ';';
    }
    text += '\n';
  }
  for (const auto& row : result.trace_rows) {
    for (const auto& cell : row)
      text += (cell.index() == 0 ? number(std::get<0>(cell)) : attribute_text(std::get<1>(cell))) + ',';
    text += '\n';
  }
  for (const auto& row : result.trace_numbers) {
    for (const auto value : row) text += number(value) + ',';
    text += '\n';
  }
  return text;
}

// Every case profile and clustering of one log.
std::string profiles_of(const minera::EventLog& log) {
  std::string all;
  for (int setting = 0; setting < 6; ++setting) {
    minera::LogToFeaturesOptions options;
    options.variant = setting == 5 ? minera::LogToFeaturesVariant::EVENT_BASED : minera::LogToFeaturesVariant::TRACE_BASED;
    options.numbers_only = setting == 1 || setting == 3;
    options.standard_keys = setting >= 2 && setting <= 3;
    if (setting == 4) {
      options.event_numeric_attributes = {"amount", "score"};
      options.event_numeric_attributes_supplied = true;
      options.event_string_attributes = {"kind", "category"};
      options.event_string_attributes_supplied = true;
      options.enable_case_duration = true;
      options.enable_case_duration_supplied = true;
    }
    all += or_error([&] { return features_text(minera::log_to_features(log, options)); }) + '\n';
  }
  for (int setting = 0; setting < 3; ++setting) {
    minera::ProfileClusteringOptions options;
    options.cluster_count = 2 + setting;
    options.standard_keys = setting == 1;
    options.include_succession_representation = setting != 2;
    minera::ReferenceProfileClusteringOptions kmeans;
    kmeans.cluster_count = options.cluster_count;
    kmeans.seed = static_cast<std::uint32_t>(setting * 7);
    all += or_error([&] {
             return minera::profile_clustering_json(minera::reference_profile_clustering_result(log, options, kmeans));
           }) +
           '\n';
  }
  return all;
}

std::string all_profiles(std::uint64_t seed) {
  const auto text = random_xes(seed, seed % 3 != 0);
  return profiles_of(xes_log(text)) + profiles_of(xes_upload(text)) + profiles_of(csv_upload(seed, seed % 4 == 1));
}

std::string kmeans_text(std::uint64_t seed) {
  Lcg rng{seed * 31 + 1};
  const auto rows = seed == 0 ? 20000u : 3 + rng.next(seed % 5 == 0 ? 12000 : 300);
  const auto dims = 1 + rng.next(6);
  const auto grid = seed % 2 == 0;  // whole numbers: ties and repeated rows
  std::vector<std::vector<double>> data(rows, std::vector<double>(dims));
  for (auto& row : data)
    for (auto& value : row)
      value = grid ? static_cast<double>(rng.next(4)) : static_cast<double>(rng.next(1000000)) / 997.0 - 300.0;
  std::string text;
  for (std::size_t clusters = 2; clusters <= 5; clusters += 3) {
    minera::ReferenceProfileClusteringOptions options;
    options.cluster_count = clusters;
    options.seed = static_cast<std::uint32_t>(seed);
    text += or_error([&] {
      const auto result = minera::reference_kmeans_labels(data, options);
      std::string labels;
      for (const auto label : result.labels) labels += std::to_string(label);
      return labels + ' ' + std::to_string(result.iterations) + ' ' + std::to_string(result.converged) + ' ' +
             std::to_string(result.tie_dependent);
    }) + '\n';
  }
  return text;
}

std::string temporal_profiles(std::uint64_t seed, std::uint32_t traces = 0) {
  const auto text = random_xes(seed + 500, seed % 2 == 0, traces, 3);
  const auto log = xes_log(text);
  const auto upload = xes_upload(text);
  std::string all;
  for (int setting = 0; setting < 4; ++setting) {
    minera::TemporalProfileOptions options;
    options.strict_attributes = setting != 1;
    options.use_business_hours = setting == 2;
    if (setting == 3) options.activity_attribute = "kind";
    all += or_error([&] { return minera::temporal_profile_json(minera::discover_temporal_profile(log, options)); }) + '\n';
    all += or_error([&] {
             return minera::temporal_profile_json(minera::discover_temporal_profile(log, options, [] { return false; }));
           }) +
           '\n';
    all += or_error([&] {
             return minera::temporal_profile_json(minera::discover_temporal_profile_as_uploaded(upload, options));
           }) +
           '\n';
  }
  return all;
}

constexpr std::size_t kPinnedLogs = 40;
constexpr std::size_t kPinnedRows = 12;
constexpr std::size_t kPinnedProfiles = 24;
const std::uint64_t kPins[kPinnedLogs + kPinnedRows + kPinnedProfiles] = {
#ifndef MG_PRINT_PINS
#include "test_review_mg_pins.inc"
#endif
};

void pinned_answers_unchanged() {
  std::size_t pin = 0;
  const auto pinned = [&](const std::string& answer, const std::string& what) {
    const auto hash = fnv1a(answer);
#ifdef MG_PRINT_PINS
    (void)what;
    std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(hash));
#else
    check(hash == kPins[pin], "pinned " + what);
#endif
    ++pin;
  };
  for (std::uint64_t seed = 0; seed < kPinnedLogs; ++seed)
    pinned(all_profiles(seed), "case profiles and clusters of random log " + std::to_string(seed));
  for (std::uint64_t seed = 0; seed < kPinnedRows; ++seed)
    pinned(kmeans_text(seed), "k-means labels of random rows " + std::to_string(seed));
  for (std::uint64_t seed = 0; seed < kPinnedProfiles; ++seed)
    pinned(temporal_profiles(seed, seed % 8 == 0 ? 3000 : 0), "temporal profile of random log " + std::to_string(seed));
}

#ifndef MG_PRINT_PINS
// One trace per part on threads, and the whole log in one pass.
void profile_parts_alike() {
  for (std::uint64_t seed = 0; seed < 30; ++seed) {
    minera::detail::set_temporal_conformance_traces_per_thread(std::numeric_limits<std::size_t>::max());
    const auto whole = temporal_profiles(seed, seed % 5 == 0 ? 600 : 0);
    minera::detail::set_temporal_conformance_traces_per_thread(1);
    const auto parts = temporal_profiles(seed, seed % 5 == 0 ? 600 : 0);
    minera::detail::set_temporal_conformance_traces_per_thread(minera::detail::kTemporalConformanceTracesPerThread);
    check(whole == parts, "temporal profile in parts vs one pass, random log " + std::to_string(seed));
  }
}

void moments_merge() {
  Lcg rng{77};
  for (int round = 0; round < 200; ++round) {
    minera::detail::ExactMoments all, first, second;
    const auto count = rng.next(40);
    const auto split = count ? rng.next(count + 1) : 0;
    for (std::uint32_t i = 0; i < count; ++i) {
      double value = static_cast<double>(rng.next(2000000)) / 7.0 - 100000.0;
      if (rng.next(9) == 0) value *= 1e12;
      if (rng.next(11) == 0) value = 1.0 / 3.0;
      if (round == 5 && i == 0) value = std::numeric_limits<double>::infinity();
      all.add(value);
      (i < split ? first : second).add(value);
    }
    first.merge(second);
    check(first.count() == all.count(), "merged count");
    if (all.count() == 0) continue;
    check(number(first.mean()) == number(all.mean()), "merged mean, round " + std::to_string(round));
    if (all.count() > 1)
      check(number(first.stdev()) == number(all.stdev()), "merged deviation, round " + std::to_string(round));
  }
}
#endif

}  // namespace

int main() {
  pinned_answers_unchanged();
#ifndef MG_PRINT_PINS
  profile_parts_alike();
  moments_merge();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MG tests passed\n";
#endif
  return 0;
}
