#pragma once

#include <cstddef>
#include <filesystem>
#include <functional>
#include <optional>
#include <ostream>
#include <string>
#include <string_view>

#include "minera/event_log.hpp"

namespace minera {

enum class XesExportVariant {
  kLineByLine,
  kElementTree,
  LINE_BY_LINE = kLineByLine,
  ETREE = kElementTree,
};

[[nodiscard]] XesExportVariant parse_xes_export_variant(
    std::string_view value);
[[nodiscard]] std::string_view xes_export_variant_name(
    XesExportVariant variant);

struct XesExportOptions {
  XesExportVariant variant = XesExportVariant::kLineByLine;
  // Unset selects compression from a .gz output suffix for file exports and
  // plain XML for in-memory serialization.
  std::optional<bool> compress;
  // Empty selects a stored log-level concept:name.  If no such attribute is
  // present, the default output has no log name; set infer_metadata to request
  // the conventional fallback name and standard declarations.
  std::string name;
  bool infer_metadata = false;
  // Opt into Minera null markers; reference exporters omit plain nulls.
  bool preserve_nulls = false;
  // Write the selected case id, activity and timestamp under the standard
  // XES keys (trace concept:name, event concept:name, time:timestamp)
  // instead of the keys they were read from, such as the CSV columns case_id
  // or activity, as pm4py's read_csv, format_dataframe and write_xes do;
  // read_xes otherwise yields no case:concept:name column. As there, another
  // column already under one of those keys (a CSV concept:name or
  // case:concept:name column) is overwritten, so it is not written, and the
  // resource and lifecycle keep their source keys. Unlike the reference, the
  // selected columns are not written a second time under their CSV names.
  // Off by default: native exports keep the source keys. The server sets it
  // for the downloads of CSV-sourced logs only.
  bool standard_keys = false;
  // Round LM-C12: with standard_keys, also write the selected resource and
  // lifecycle under org:resource and lifecycle:transition (the app's
  // download), so ProM, Disco and pm4py see who did each step and whether it
  // started or completed; as for the activity, another column already under
  // that key is overwritten. Off by default (pm4py keeps their CSV names).
  bool standard_role_keys = false;
  // Write each selected timestamp that carries a non-zero UTC offset on the
  // UTC clock (+00:00), as pandas normalizes a CSV timestamp column before
  // pm4py.write_xes. pm4py reads XES dates as wall-clock UTC, so a download
  // that kept "+02:00" would be read two hours off. The server sets it for
  // the downloads of CSV-sourced logs; an XES source keeps its own clock.
  bool utc_timestamps = false;
};

// Serializes an event log as XES (eXtensible Event Stream, IEEE 1849-2016) —
// the standard interchange format read by ProM and other
// process-mining tools. Each trace carries its case id as `concept:name`;
// each event carries its activity as `concept:name`, its timestamp as
// `time:timestamp`, and — when present — its resource as `org:resource`.
// Timestamps that parse as instants retain their clock fields and offset and
// written as <date> attributes; a non-empty timestamp in an unrecognized
// format is preserved verbatim as a <string> so no data is lost, and an
// empty one is omitted. Explicit date attributes must contain a valid instant
// and are rejected otherwise. Generic event attributes are written under the
// XES type each was imported with (CSV columns as strings), so extra data
// round-trips. An explicit non-empty `name` overrides a stored log name.
void write_xes(std::ostream& out,
               const EventLog& log,
               std::string_view name = {});

[[nodiscard]] std::string to_xes(const EventLog& log,
                                 std::string_view name = {});

// Serializes plain XML or gzip bytes according to the explicit option.
[[nodiscard]] std::string serialize_xes(
    const EventLog& log, const XesExportOptions& options = {});

// Round PO: the log with `made(i)` in place of each trace i, which has as many
// events. A trace is made as it is written, on up to four threads, and not
// held: a relabelled copy of 6.8 million events was refused on 16 GB.
[[nodiscard]] std::string serialize_xes(const EventLog& log, const XesExportOptions& options,
                                        const std::function<Trace(std::size_t)>& made);

// Writes binary-safe XES output. Compression defaults from the .gz suffix;
// an explicitly compressed path without that suffix receives one.
[[nodiscard]] std::filesystem::path export_xes_event_log(
    const std::filesystem::path& path, const EventLog& log,
    const XesExportOptions& options = {});

}  // namespace minera
