// The open log (after any filters) as a CSV file, from the cases the Event log
// view already loaded: one row per event with case_id, activity, timestamp,
// resource and lifecycle (the column names Minera's CSV import reads as they
// are), then the event attributes and the case attributes as "case:<key>"
// (pm4py's spelling). Opens again in Minera, pm4py, Excel and other tools.

import { type Trace } from "./types";

const FIXED = ["case_id", "activity", "timestamp", "resource", "lifecycle"] as const;

/** A CSV field, quoted when it holds a comma, quote, line break or edge space (RFC 4180). */
export function csvField(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The cases as CSV text (with a header row and CRLF line ends, as spreadsheets write them). */
export function logCsvText(traces: readonly Trace[], activityNames: readonly string[]): string {
  let resource = false, lifecycle = false;
  const eventKeys: string[] = [], seenEvent = new Set<string>(FIXED);
  const caseKeys: string[] = [], seenCase = new Set<string>();
  for (const trace of traces) {
    for (const key of Object.keys(trace.attributes ?? {})) if (!seenCase.has(key)) {seenCase.add(key); caseKeys.push(key);}
    for (const event of trace.events) {
      resource ||= event.resource !== undefined;
      lifecycle ||= event.lifecycle !== undefined;
      for (const key of Object.keys(event.attributes ?? {})) if (!seenEvent.has(key)) {seenEvent.add(key); eventKeys.push(key);}
    }
  }
  // A case attribute named like a fixed or event column keeps its "case:" prefix, so no two columns share a name.
  const header = ["case_id", "activity", "timestamp", ...(resource ? ["resource"] : []), ...(lifecycle ? ["lifecycle"] : []),
    ...eventKeys, ...caseKeys.map((key) => `case:${key}`)];
  const lines = [header.map(csvField).join(",")];
  for (const trace of traces) {
    const caseCells = caseKeys.map((key) => csvField(trace.attributes?.[key]));
    for (const event of trace.events) {
      const row = [csvField(trace.case_id), csvField(activityNames[event.activity] ?? ""), csvField(event.timestamp)];
      if (resource) row.push(csvField(event.resource));
      if (lifecycle) row.push(csvField(event.lifecycle));
      for (const key of eventKeys) row.push(csvField(event.attributes?.[key]));
      row.push(...caseCells);
      lines.push(row.join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}

/** "receipt.xes" -> "receipt - filtered" when filters were applied, else "receipt"; a converted
 * upload loses both extensions ("receipt.parquet.csv" -> "receipt"). */
export function exportBaseName(dataset: string, filtered: boolean): string {
  const known = /\.(?:gz|csv|tsv|txt|xes|parquet|xlsx|xlsm|json|jsonocel|xmlocel|sqlite3?)$/i;
  let base = dataset.replace(/\.gz$/i, "").replace(/\.[^.]+$/, "");
  while (known.test(base)) base = base.replace(known, "");
  base ||= "log";
  return filtered ? `${base} - filtered` : base;
}
