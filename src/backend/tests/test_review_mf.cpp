// Round MF: the views a big log opens on answer sooner, the same answer.
//
// - The temporal profile conformance (conform_log) works out each event's
//   activity, instants and profile name once and walks a big log's traces in
//   parts on threads: on random logs (labels and times sometimes missing or
//   unreadable, a second time key sometimes absent) read as a log, a table
//   and a lazy table, under strict and lenient reads, business hours, three
//   zetas, profiles with zero-deviation and unknown pairs and an invalid
//   one, the answer (or the error) is pinned from the round before's build
//   (made with -DMF_PRINT_PINS against its libminera_core.a), and the same
//   with every trace its own part on a thread as in one pass, also with the
//   key `activity` read literally.
// - detail::temporal_conformance_compact_json writes each pair once and each
//   trace as [case, pair, elapsed, distance, ...] with the full form's
//   numbers; a trace naming two cases gives nullopt, an invalid deviation
//   raises as the full form.
// - detail::discover_process_tree_view_prepared on the prepared log (or the
//   log itself where preparing changes nothing) gives the tree of
//   discover_process_tree(EventDataView(log)), and the same error, on
//   random logs under four miner settings and two activity keys.

#include "minera/activity_alias.hpp"
#include "minera/event_data.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/json_export.hpp"
#include "minera/log_conversion.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/xes_event_log_importer.hpp"

#ifndef MF_PRINT_PINS
#include "../mine_shared_logs_internal.hpp"
#include "../temporal_conformance_detail.hpp"
#endif

#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <limits>
#include <optional>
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

std::string two_digits(unsigned value) {
  return (value < 10 ? "0" : "") + std::to_string(value);
}

std::string xes_date(unsigned second) {
  return "2020-01-" + two_digits(1 + second / 86400 % 28) + 'T' + two_digits(second / 3600 % 24) + ':' +
         two_digits(second / 60 % 60) + ':' + two_digits(second % 60) + ".000+00:00";
}

// A random log read from XES. `odd` makes a few events lack their label or
// time, carry an unreadable second time, or a label of another attribute.
minera::EventLog random_log(std::uint64_t seed, bool odd, std::uint32_t traces = 0) {
  Lcg rng{seed * 7919 + 17};
  const auto alphabet = 2 + rng.next(6);
  const auto count = traces ? traces : 1 + rng.next(30);
  const auto longest = 1 + rng.next(10);
  std::ostringstream xes;
  xes << "<?xml version=\"1.0\"?><log>";
  unsigned second = 0;
  for (std::uint32_t t = 0; t < count; ++t) {
    xes << "<trace><string key=\"concept:name\" value=\"c" << t << "\"/>";
    const auto length = 1 + rng.next(longest);
    for (std::uint32_t e = 0; e < length; ++e) {
      // Steps from a few seconds to a few days apart, sometimes back in time.
      second += rng.next(5) == 0 ? rng.next(300000) : rng.next(4000);
      const auto at = rng.next(9) == 0 && second > 5000 ? second - rng.next(5000) : second;
      const auto activity = std::string(1, static_cast<char>('a' + rng.next(alphabet)));
      const auto quirk = odd ? rng.next(25) : 99;
      xes << "<event>";
      if (quirk != 0) xes << "<string key=\"concept:name\" value=\"" << activity << "\"/>";
      xes << "<string key=\"activity\" value=\"" << (quirk == 1 ? "z" : activity) << "\"/>";
      if (quirk != 2) xes << "<date key=\"time:timestamp\" value=\"" << xes_date(at) << "\"/>";
      if (quirk == 3) xes << "<string key=\"start\" value=\"soon\"/>";
      else if (quirk != 4) xes << "<date key=\"start\" value=\"" << xes_date(at > 600 ? at - rng.next(600) : at) << "\"/>";
      xes << "</event>";
    }
    xes << "</trace>";
  }
  xes << "</log>";
  std::istringstream in(xes.str());
  return minera::import_xes_event_log(in, minera::XesImportOptions{});
}

template <typename F>
std::string or_error(const F& make) {
  try {
    return make();
  } catch (const std::exception& error) {
    return std::string("error ") + error.what();
  }
}

struct Setting {
  bool strict;
  bool business;
  double zeta;
  int keys;  // 0: defaults, 1: the "start" time as the target, 2: the `activity` attribute
};

const Setting kSettings[] = {
    {true, false, 1.0, 0}, {false, false, 0.5, 0}, {true, false, 3.0, 0}, {false, true, 1.0, 0},
    {false, false, 1.0, 1}, {true, false, 1.0, 1},  {false, false, 0.5, 2}, {true, true, 0.5, 2},
};

minera::TemporalProfileOptions options_of(const Setting& setting) {
  minera::TemporalProfileOptions options;
  options.strict_attributes = setting.strict;
  options.use_business_hours = setting.business;
  options.zeta = setting.zeta;
  if (setting.keys == 1) options.target_timestamp_attribute = "start";
  if (setting.keys == 2) options.activity_attribute = "activity";
  return options;
}

// The profile the check reads: the log's own (read leniently), with a few
// deviations set to zero, an entry of unknown steps, and (`invalid`) a
// zero count, which the check refuses.
minera::TemporalProfile profile_of(const minera::EventLog& log, const minera::TemporalProfileOptions& options,
                                   std::uint64_t seed, bool invalid) {
  auto lenient = options;
  lenient.strict_attributes = false;
  lenient.use_business_hours = false;
  minera::TemporalProfile profile;
  try {
    profile = minera::discover_temporal_profile(log, lenient);
  } catch (const std::exception&) {
  }
  Lcg rng{seed + 3};
  for (auto& entry : profile.entries)
    if (rng.next(5) == 0) entry.standard_deviation_seconds = 0.0;
  minera::TemporalProfileEntry unknown;
  unknown.source = "q";
  unknown.target = "a";
  unknown.count = 2;
  unknown.mean_seconds = 10.0;
  unknown.standard_deviation_seconds = 1.0;
  profile.entries.push_back(unknown);
  if (invalid && !profile.entries.empty()) profile.entries.front().count = 0;
  return profile;
}

enum class Shape { kLog, kTable, kLazy };

minera::TemporalConformanceResult conform(const minera::EventLog& log, Shape shape, const minera::TemporalProfile& profile,
                                          const minera::TemporalProfileOptions& options) {
  switch (shape) {
    case Shape::kLog:
      return minera::conform_temporal_profile(minera::EventDataView(log), profile, options);
    case Shape::kTable: {
      const auto table = minera::event_log_to_table(log);
      return minera::conform_temporal_profile(minera::EventDataView(table), profile, options);
    }
    case Shape::kLazy: {
      const auto table = minera::event_log_to_lazy_table(log);
      return minera::conform_temporal_profile(minera::EventDataView(table), profile, options);
    }
  }
  return {};
}

std::string answer(const minera::EventLog& log, Shape shape, const minera::TemporalProfile& profile,
                   const minera::TemporalProfileOptions& options) {
  return or_error([&] { return minera::temporal_conformance_json(conform(log, shape, profile, options)); });
}

// Every answer of one random log, under every setting and shape.
std::string all_answers(std::uint64_t seed) {
  const auto log = random_log(seed, seed % 3 != 0);
  std::string all;
  for (std::size_t s = 0; s < std::size(kSettings); ++s) {
    const auto options = options_of(kSettings[s]);
    const auto profile = profile_of(log, options, seed * 31 + s, (seed + s) % 11 == 0);
    for (const auto shape : {Shape::kLog, Shape::kTable, Shape::kLazy}) {
      const minera::LiteralActivityKeyScope literal(kSettings[s].keys == 2 && shape == Shape::kLog && seed % 2 == 0);
      all += answer(log, shape, profile, options) + '\n';
    }
  }
  return all;
}

constexpr std::size_t kPinnedLogs = 48;
const std::uint64_t kPins[kPinnedLogs] = {
#ifndef MF_PRINT_PINS
#include "test_review_mf_pins.inc"
#endif
};

void pinned_answers_unchanged() {
  for (std::uint64_t seed = 0; seed < kPinnedLogs; ++seed) {
    const auto hash = fnv1a(all_answers(seed));
#ifdef MF_PRINT_PINS
    std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(hash));
#else
    check(hash == kPins[seed], "pinned temporal conformance of random log " + std::to_string(seed));
#endif
  }
}

#ifndef MF_PRINT_PINS
// One trace per part on threads, and the whole log in one pass.
void parts_alike() {
  const auto both = [](const std::function<std::string()>& make) {
    minera::detail::set_temporal_conformance_traces_per_thread(std::numeric_limits<std::size_t>::max());
    const auto whole = make();
    minera::detail::set_temporal_conformance_traces_per_thread(1);
    const auto parts = make();
    minera::detail::set_temporal_conformance_traces_per_thread(minera::detail::kTemporalConformanceTracesPerThread);
    return std::make_pair(whole, parts);
  };
  for (std::uint64_t seed = 0; seed < 60; ++seed) {
    const auto [whole, parts] = both([&] { return all_answers(seed); });
    check(whole == parts, "conformance in parts vs one pass, random log " + std::to_string(seed));
  }
  // A big log at the default part size, and its first error.
  const auto big = random_log(7, true, 9000);
  for (const auto& setting : kSettings) {
    const auto options = options_of(setting);
    const auto profile = profile_of(big, options, 5, false);
    const auto [whole, parts] = both([&] { return answer(big, Shape::kLog, profile, options); });
    check(whole == parts, "conformance of a 9,000-trace log in parts");
    check(answer(big, Shape::kLog, profile, options) == whole, "conformance at the default part size");
  }
  // The literal `activity` key reaches every part's thread.
  const auto log = random_log(11, false, 4000);
  auto options = options_of(kSettings[6]);
  const auto profile = profile_of(log, options, 9, false);
  const minera::LiteralActivityKeyScope literal(true);
  const auto [whole, parts] = both([&] { return answer(log, Shape::kLog, profile, options); });
  check(whole == parts, "a literal activity key on every thread");
}

minera::TemporalDeviation deviation(std::string case_id, std::string source, std::string target, double elapsed,
                                    double distance, bool sentinel = false) {
  return {std::move(case_id), std::move(source), std::move(target), elapsed, distance, sentinel};
}

void compact_json() {
  using minera::detail::temporal_conformance_compact_json;
  const minera::TemporalConformanceResult result = {
      {deviation("c1", "A", "B", 60.5, 3.25), deviation("c1", "B", "C", 0.1, 1e-7)},
      {},
      {deviation("c\"3", "A", "B", 1.0 / 3.0, static_cast<double>(std::numeric_limits<std::int64_t>::max()), true)},
  };
  const auto compact = temporal_conformance_compact_json(result);
  check(compact.has_value(), "compact form of one case per trace");
  check(compact.value_or("") ==
            "{\"family\":\"TEMPORAL_PROFILE_CONFORMANCE\",\"trace_count\":3,\"deviation_count\":3,"
            "\"pairs\":[[\"A\",\"B\"],[\"B\",\"C\"]],"
            "\"traces\":[[\"c1\",0,60.5,3.25,1,0.10000000000000001,9.9999999999999995e-08],[],"
            "[\"c\\\"3\",0,0.33333333333333331,9223372036854775807]]}",
        "compact form written: " + compact.value_or("none"));
  // The full form writes the same numbers.
  const auto full = minera::temporal_conformance_json(result);
  check(full.find("\"elapsed_seconds\":0.33333333333333331") != std::string::npos &&
            full.find("\"standard_deviation_distance\":9.9999999999999995e-08") != std::string::npos,
        "the full form's numbers: " + full);
  check(temporal_conformance_compact_json({}).value_or("") ==
            "{\"family\":\"TEMPORAL_PROFILE_CONFORMANCE\",\"trace_count\":0,\"deviation_count\":0,\"pairs\":[],"
            "\"traces\":[]}",
        "compact form of no traces");
  check(!temporal_conformance_compact_json({{deviation("c1", "A", "B", 1, 2), deviation("c2", "A", "B", 1, 2)}}),
        "a trace naming two cases has no compact form");
  const auto raised = or_error([&] {
    return temporal_conformance_compact_json({{deviation("c1", "A", "B", -1, 2)}}).value_or("none");
  });
  const auto raised_full = or_error([&] { return minera::temporal_conformance_json({{deviation("c1", "A", "B", -1, 2)}}); });
  check(raised == raised_full && raised.starts_with("error "), "an invalid deviation raises alike: " + raised);
}

void view_prepared_tree() {
  int shared = 0;
  for (std::uint64_t seed = 0; seed < 80; ++seed) {
    const auto log = random_log(seed + 1000, seed % 4 == 0);
    for (int setting = 0; setting < 8; ++setting) {
      minera::InductiveMinerOptions options;
      if (setting & 1) options.variant = minera::InductiveMinerVariant::kImf, options.noise_threshold = 0.2;
      if (setting & 2) options.activity_key = "activity";
      if (setting & 4) options.sort_events_by_timestamp = true;
      const auto expected = or_error([&] {
        return minera::process_tree_json(minera::discover_process_tree(minera::EventDataView(log), options));
      });
      const auto got = or_error([&] {
        if (minera::detail::inductive_event_log_is_prepared(log, options)) {
          ++shared;
          return minera::process_tree_json(minera::detail::discover_process_tree_view_prepared(log, options));
        }
        const auto prepared = minera::prepare_inductive_event_log(log, options);
        return minera::process_tree_json(minera::detail::discover_process_tree_view_prepared(prepared, options));
      });
      check(got == expected, "view-prepared tree, log " + std::to_string(seed) + " setting " + std::to_string(setting));
    }
  }
  check(shared > 0, "some logs need no preparation");
}
#endif

}  // namespace

int main() {
  pinned_answers_unchanged();
#ifndef MF_PRINT_PINS
  parts_alike();
  compact_json();
  view_prepared_tree();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MF tests passed\n";
#endif
  return 0;
}
