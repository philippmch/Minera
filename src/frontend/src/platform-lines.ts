// Round LM-C337: what the machine a program runs on writes between the program's own lines.
//
//   @timestamp               @message
//   2026-01-05 00:12:41.030  START RequestId: 8f2c… Version: $LATEST
//   2026-01-05 00:12:41.092  {"level":"INFO","message":"Order accepted","orderId":"SO-410200",…}
//   2026-01-05 00:12:41.096  END RequestId: 8f2c…
//   2026-01-05 00:12:41.097  REPORT RequestId: 8f2c…  Duration: 61.80 ms  Billed Duration: 62 ms …
//
// CloudWatch keeps AWS Lambda's lines beside those of the function. With three of four rows no message, none of the messages was read as the record
// it is: each run of the function was a case, and all of them went "START RequestId", …, "REPORT RequestId". They say nothing of what was done.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const LINE = /^\s*(?:(?:START|END|REPORT) RequestId: [\da-f]{8}-|INIT_START Runtime Version: |INIT_REPORT Init Duration: |RESTORE_(?:START|REPORT) |XRAY TraceId: |(?:EXTENSION|TELEMETRY|LOGS)\tName: |\{\s*"time"\s*:\s*"[^"]*"\s*,\s*"type"\s*:\s*"platform\.)/;
/** Rows of the sample such lines must be at the least. */
const FEWEST = 2;

/** The column in which such lines stand between others; -1 where there is none, or nothing else is in it. */
export function platformColumn(names: readonly string[], rows: readonly (readonly string[])[]): number {
  return names.findIndex((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), lines = values.filter((value) => LINE.test(value)).length;
    return lines >= FEWEST && lines < values.length;
  });
}

const read = new WeakMap<File, string>();
export function keepPlatformLines(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const platformLinesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const platformJob = tableJob("platform lines", ({ delimiter, at }: { delimiter: string; at: number }) => (text) => {
  const rows = new CellRows(text, delimiter, [at]);
  while (rows.next()) if (rows.index === 0 || rows.single || !LINE.test(rows.cell(0) ?? "")) rows.keep();
  return rows.written();
});

/** The table without them; null for a table that has none. */
export async function fileWithoutPlatformLines(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || !/RequestId: |INIT_START |"platform\./.test(sample.replace(/""/g, '"'))) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), at = platformColumn(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (at < 0) return null;
  const written = await fileRewrittenBy(file, platformJob, { delimiter, at });
  read.set(written, "The lines AWS Lambda writes itself (“START”, “END”, “REPORT”) are left out: they say when the program ran, not what it did.");
  return written;
}
