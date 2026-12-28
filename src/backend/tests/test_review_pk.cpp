// Round PK: what tools make of a big log takes less memory.
//
// - A gzip member written piece by piece is the one compressed at once, byte
//   for byte; so is the XES written straight into it.
// - Entries that many cases share are written once while
//   RepeatedResultsByReference lives, and in full otherwise.
// - A text stream that is refused memory says nothing and drops what follows:
//   the watch remembers it.

#include "../gzip_codec.hpp"
#include "../gzip_parallel.hpp"
#include "../xes_gzip.hpp"
#if defined(__linux__) || defined(__APPLE__)
#include "../tools/memory_watch.hpp"
#endif
#include "minera/analysis_json_traces.hpp"
#include "minera/dfg_alignment.hpp"
#include "minera/json_export.hpp"
#include "minera/xes_export.hpp"

#include <cstdint>
#include <iostream>
#include <memory>
#include <new>
#include <ostream>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

std::string lines(std::size_t size) {
  std::string text;
  text.reserve(size + 64);
  for (std::uint64_t line = 1; text.size() < size; ++line)
    text += "event " + std::to_string(line * 2654435761U % 1000003U) + " of case " + std::to_string(line / 7) + "\n";
  text.resize(size);
  return text;
}

std::string in_pieces(std::string_view text, std::size_t piece, int level) {
  minera::detail::GzipParallelBuffer buffer(level);
  std::ostream out(&buffer);
  for (std::size_t at = 0; at < text.size(); at += piece) {
    if (at % 3 == 0) out.put(text[at]), out << text.substr(at + 1, piece - 1);
    else out << text.substr(at, piece);
  }
  return buffer.finish();
}

void gzip_in_pieces() {
  constexpr std::size_t part = std::size_t{8} << 20;
  // Nothing, a little, whole parts, and more than there are threads for.
  for (const std::size_t size : {std::size_t{0}, std::size_t{100}, part, 4 * part, 4 * part + 1, 5 * part + 12'345}) {
    const auto text = lines(size);
    const auto whole = minera::detail::gzip_compress_parallel(text, 1);
    const auto what = std::to_string(size) + " bytes";
    check(in_pieces(text, 1'000'003, 1) == whole, what + ": in pieces");
    check(minera::detail::gzip_decompress(whole, text.size() + 1) == text, what + ": inflated");
  }
  const auto text = lines(5 * part);
  check(in_pieces(text, text.size(), 1) == minera::detail::gzip_compress_parallel(text, 1), "in one piece");
}

minera::EventLog orders() {
  minera::EventLog log;
  for (int c = 0; c < 300; ++c) {
    minera::Trace trace;
    trace.case_id = "k" + std::to_string(c);
    for (const char* step : {"Order", "Check", "Ship"}) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = step;
      event.timestamp = "2024-01-01T00:00:00";
      trace.events.push_back(event);
    }
    log.traces.push_back(trace);
  }
  return log;
}

void xes_straight_into_gzip() {
  const auto log = orders();
  minera::XesExportOptions options;
  check(minera::detail::serialize_xes_gzip(log, options, 6) ==
            minera::detail::gzip_compress_parallel(minera::serialize_xes(log, options), 6),
        "the XES is another one");
}

void shared_entries_once() {
  minera::DfgAlignmentResult fits, deviates, none;
  fits.alignment = {{"Order", "Order"}};
  deviates.alignment = {{"Order", "Order"}, {"Check", ">>"}};
  deviates.cost = 10000;
  deviates.fitness = 0.5;
  none.computed = false;
  const auto json = [](std::vector<minera::DfgAlignmentResult> alignments, bool once) {
    const minera::RepeatedResultsByReference repeated(once);
    minera::DfgAlignmentLogResult result;
    result.unique_variants = alignments.empty() ? 0 : 1;
    result.alignments = std::move(alignments);
    return minera::dfg_alignment_json(result, nullptr, nullptr);
  };
  const auto entry = [&](const minera::DfgAlignmentResult& alignment) {
    const auto text = json({alignment}, false);
    const auto from = text.find('[');
    return text.substr(from + 1, text.rfind(']') - from - 1);
  };
  const auto a = entry(fits), b = entry(deviates), c = entry(none);
  const std::string head = "{\"family\": \"DFG\", \"variant\": \"CLASSIC\", \"unique_variants\": 1, \"alignments\": ";
  check(json({fits, deviates, fits, none}, false) == head + "[" + a + "," + b + "," + a + "," + c + "]}", "written in full");
  check(json({fits, deviates, fits, none}, true) ==
            head + "{\"results\": [" + a + ", " + b + ", " + c + "], \"of_case\": [0, 1, 0, 2]}}",
        "written once: " + json({fits, deviates, fits, none}, true));
  // Enough cases for several threads.
  std::vector<minera::DfgAlignmentResult> many;
  std::string of_case;
  for (int n = 0; n < 50'000; ++n) {
    many.push_back(n % 3 == 2 ? deviates : fits);
    of_case += (n ? ", " : "") + std::string(n % 3 == 2 ? "1" : "0");
  }
  check(json(std::move(many), true) == head + "{\"results\": [" + a + ", " + b + "], \"of_case\": [" + of_case + "]}}",
        "50,000 cases");
}

#if defined(__linux__) || defined(__APPLE__)
void refusals_are_remembered() {
  // 100 MB are held and a machine of 520 MB lets a request have 390.
  const std::vector<char> held(100'000'000, 'x');
  const std::string piece(1'000, 'y');
  watch_memory_from_now_on(std::uint64_t{520} << 20, [] {}, [] { throw std::bad_alloc(); });
  {
    const MemoryWatchScope watched(true);
    std::ostringstream out;
    for (int n = 0; n < 1'000; ++n) out << piece;
    check(!watched.refused() && out.view().size() == 1'000'000, "a short text is written");
    try {
      for (int n = 0; n < 300'000; ++n) out << piece;
    } catch (const std::bad_alloc&) {
    }
    check(out.view().size() < 301'000'000 && watched.refused(), "a long one is cut short, and that is known");
    const std::unique_ptr<char[]> buffer(new (std::nothrow) char[300'000'000]);
    check(buffer != nullptr, "who asks without exceptions is not refused");
  }
  check(!t_memory_watch.refused && held.back() == 'x', "the next request starts anew");
  watch_memory_from_now_on(0, nullptr, nullptr);
}
#endif

}  // namespace

int main() {
#if defined(__linux__) || defined(__APPLE__)
  refusals_are_remembered();
#endif
  gzip_in_pieces();
  xes_straight_into_gzip();
  shared_entries_once();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PK: all checks passed\n";
  return 0;
}
