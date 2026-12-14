// Review KK1 (usability round): an OCEL CSV whose time column holds European
// numeric dates is read day-first as a whole when its cells show only the
// day-first order, also when the first cell is ambiguous ("05.01.2026").
// pm4py 2.7.22's read_ocel_csv lets pandas guess the format from the first
// cell (month-first), which misreads early January or refuses the file;
// this is a deliberate divergence, as for the CSV event log importer (KH1).
// US columns and columns without a telling cell keep pandas' guess.
#include "minera/ocel_csv.hpp"

#include <cassert>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

using namespace minera;

namespace {

std::map<std::string, std::string> times(const std::string& csv) {
  const auto ocel = parse_ocel_csv(csv);
  std::map<std::string, std::string> out;
  for (const auto& event : ocel.events) out[event.id] = event.timestamp;
  return out;
}

const char* kHeader = "ocel:eid,ocel:activity,ocel:timestamp,ocel:type:order\n";

void european_first_ambiguous() {
  const auto t = times(std::string(kHeader) +
                       "e1,Create,05.01.2026 08:00,['o1']\n"
                       "e2,Pay,26.01.2026 19:31,['o1']\n"
                       "e3,Ship,03.02.2026 10:15,['o1']\n");
  assert(t.at("e1").starts_with("2026-01-05T08:00"));
  assert(t.at("e2").starts_with("2026-01-26T19:31"));
  assert(t.at("e3").starts_with("2026-02-03T10:15"));
}

void european_slashes_first_telling() {
  const auto t = times(std::string(kHeader) +
                       "e1,Create,13/01/2026 08:00:00,['o1']\n"
                       "e2,Pay,02/03/2026 09:00:00,['o1']\n");
  assert(t.at("e1").starts_with("2026-01-13T08:00:00"));
  assert(t.at("e2").starts_with("2026-03-02T09:00:00"));
}

void us_and_ambiguous_keep_month_first() {
  const auto us = times(std::string(kHeader) +
                        "e1,Create,01/05/2026 08:00,['o1']\n"
                        "e2,Pay,01/26/2026 19:31,['o1']\n");
  assert(us.at("e1").starts_with("2026-01-05T08:00"));
  assert(us.at("e2").starts_with("2026-01-26T19:31"));
  const auto ambiguous = times(std::string(kHeader) + "e1,Create,02/03/2026 08:00,['o1']\n");
  assert(ambiguous.at("e1").starts_with("2026-02-03T08:00"));
  const auto iso = times(std::string(kHeader) + "e1,Create,2026-01-05 08:00:00,['o1']\n");
  assert(iso.at("e1").starts_with("2026-01-05"));
}

}  // namespace

int main() {
  european_first_ambiguous();
  european_slashes_first_telling();
  us_and_ambiguous_keep_month_first();
  std::cout << "review kk1 tests passed\n";
}
