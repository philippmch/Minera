// Round LM-C163: most exports write their times without a time zone ("07.08.2026 17:45"). They are read as they stand,
// which the page called "2026-08-07 17:45 UTC" in every list, sentence and caption, though nobody ever said UTC: whoever
// knew the time to be Berlin's wondered whether two hours had been taken off. Here it is looked at how the opened file
// writes its times; those of a log that names no zone are then shown as the file has them, without one.
import type { MineOptions } from "./api";
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { logColumnRoles } from "./components/LogColumnsLine";
import { looksLikeDate } from "./csv-column-guess";
import { rowZonesOf } from "./csv-row-zones";

/** As much of the file as is looked at, and rows of it. */
const HEAD = 1 << 16, ROWS = 400;
/** A time of day, and a zone behind one ("17:45Z", "17:45:00 +02:00", "5:45 PM CET"). */
const CLOCK = /\d\s?[:.hH]\s?[0-5]\d/, ZONED = /\d(?:\s*[ap]\.?\s?m\.?)?\s*(?:Z|[+\-−]\d\d(?::?\d\d)?|\(?(?:UTC|GMT|[A-Z]{3,5})\)?.*|\[?[A-Z][a-z]+\/[A-Z]\w+\]?)$/;
/** The name of a column whose times are in UTC says so. */
const SAYS_ZONE = /(?:^|[^a-z])(?:utc|gmt|zulu)(?:[^a-z]|$)|[a-z](?:UTC|GMT)$/i;

/** Whether the cells are times and none names a zone; false where there are none to go by. */
export function namesNoZone(cells: readonly string[]): boolean {
  const filled = cells.map((cell) => cell.trim()).filter(Boolean);
  // A bare number counts from a moment in UTC (Unix time), or is a day written in eight digits, which has no time.
  const written = filled.filter((cell) => !/^[-+]?\d+(?:[.,]\d+)?$/.test(cell) && (CLOCK.test(cell) || looksLikeDate(cell)));
  return written.length > 0 && written.length >= filled.length * 0.5 && !written.some((cell) => {
    const clock = CLOCK.exec(cell);
    return clock !== null && ZONED.test(cell.slice(clock.index));
  });
}

/** Whether the opened table or XES log writes its times without a zone; false where the file can no longer be read. */
export async function fileNamesNoZone(file: File, options: Partial<MineOptions>): Promise<boolean> {
  if (/\.gz$/i.test(file.name)) return false;
  // Read as written though a column names the zone of each: all on one clock, whichever it is.
  if (rowZonesOf(file)?.applied === false) return true;
  const text = await file.slice(0, HEAD).text().catch(() => "");
  if (/\.xes$/i.test(file.name)) return namesNoZone([...text.matchAll(/<date\s+key="time:timestamp"\s+value="([^"]*)"/g)].map(([, value]) => value));
  const header = csvHeaderLine(text);
  if (!header) return false;
  const rows = csvDataRows(text, file.size > HEAD, ROWS), delimiter = options.delimiter ?? delimiterForHeader(file.name, header, rows) ?? ",", names = csvHeaderNames(header, delimiter);
  const column = logColumnRoles(names, options as MineOptions).timestampColumn, at = column ? names.indexOf(column) : -1;
  return at >= 0 && !SAYS_ZONE.test(column!) && namesNoZone(rows.map((row) => csvHeaderNames(row, delimiter)[at] ?? ""));
}
