// XES logs that store their times as text (<string key="time:timestamp">,
// pm4py's 10_orders.xes: "2019/11/03 01:11:19.000") have no times for the
// backend, so Timing showed no durations while the Event log listed them.
// The browser reads such text; the notice re-opens the log as a CSV, whose
// reader parses dates (round KX).
import type { MineraExport, Trace } from "./types";
import { parseTime } from "./timing-overview";
import { zonedTimeText } from "./zoned-times";
import { timeColumnRewrite } from "./csv-date-time";

/**
 * How the browser reads the log's time texts when the backend found none:
 * the first text and the conversion that writes each one as a time the CSV
 * reader takes, else null. Round LM-C12: besides dates the browser parses and
 * zone names (LM-C4), the column-wide formats LM-C5/LM-C11 rewrite for CSV
 * files (Oracle timestamps, compact digits, Unix times, Excel serials), so an
 * XES log written with them gets the same offer.
 */
export function textTimesReader(data: Pick<MineraExport, "performance" | "event_count">, traces: readonly Trace[]): { example: string; convert: (text: string) => string | null } | null {
  if (!data.event_count || data.performance?.timed_traces !== 0) return null;
  const sample: string[] = [];
  outer: for (const trace of traces) for (const event of trace.events) {
    const text = event.timestamp?.trim();
    if (!text) continue;
    sample.push(text);
    if (sample.length >= 200) break outer;
  }
  if (!sample.length) return null;
  // Round LM-C4: also a time that names its zone ("2024-01-15 10:00:00 CET").
  if (sample.every((text) => Number.isFinite(parseTime(text)) || zonedTimeText(text) !== null))
    return { example: sample[0], convert: (text) => zonedTimeText(text) ?? text };
  const rewrite = timeColumnRewrite(sample.map((text) => [text]), 0);
  if (!rewrite || !sample.every((text) => rewrite.convert(text) !== null)) return null;
  return { example: sample[0], convert: (text) => rewrite.convert(text.trim()) ?? text };
}

/**
 * The first time text of the log when the backend found no times but the
 * browser reads them as dates, else null.
 */
export function textTimeExample(data: Pick<MineraExport, "performance" | "event_count">, traces: readonly Trace[]): string | null {
  return textTimesReader(data, traces)?.example ?? null;
}

/**
 * Round LM-C11: the first time text of the log when neither the backend nor
 * the browser reads its times as dates (an unknown format), else null.
 */
export function unreadableTimeExample(data: Pick<MineraExport, "performance" | "event_count">, traces: readonly Trace[]): string | null {
  if (!data.event_count || data.performance?.timed_traces !== 0 || textTimeExample(data, traces) !== null) return null;
  for (const trace of traces) for (const event of trace.events) {
    const text = event.timestamp?.trim();
    if (text) return text;
  }
  return null;
}

const CASE = "case:concept:name", ACTIVITY = "concept:name", TIME = "time:timestamp";
const RESOURCE = "org:resource", LIFECYCLE = "lifecycle:transition";

const cell = (value: string | null | undefined) => {
  const text = value ?? "";
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * The log as a CSV with pm4py's column names (case attributes as case:...,
 * then the other event attributes), and the columns to open it with.
 */
export function tracesCsv(data: Pick<MineraExport, "activities">, traces: readonly Trace[], convert: (text: string) => string | null = zonedTimeText) {
  const hasResource = traces.some((trace) => trace.events.some((event) => event.resource !== undefined));
  const hasLifecycle = traces.some((trace) => trace.events.some((event) => event.lifecycle !== undefined));
  const caseKeys = new Set<string>(), eventKeys = new Set<string>();
  const taken = new Set([CASE, ACTIVITY, TIME, RESOURCE, LIFECYCLE]);
  for (const trace of traces) {
    for (const key of Object.keys(trace.attributes ?? {})) if (key !== "concept:name") caseKeys.add(key);
    for (const event of trace.events) for (const key of Object.keys(event.attributes ?? {})) if (!taken.has(key)) eventKeys.add(key);
  }
  const cases = [...caseKeys].filter((key) => !taken.has(`case:${key}`));
  const extra = [...eventKeys].filter((key) => !cases.some((name) => `case:${name}` === key));
  const header = [CASE, ACTIVITY, TIME, ...(hasResource ? [RESOURCE] : []), ...(hasLifecycle ? [LIFECYCLE] : []),
    ...cases.map((key) => `case:${key}`), ...extra];
  const lines = [header.map(cell).join(",")];
  for (const trace of traces) for (const event of trace.events) {
    lines.push([trace.case_id, data.activities[event.activity]?.name ?? "", (event.timestamp && convert(event.timestamp)) ?? event.timestamp,
      ...(hasResource ? [event.resource] : []), ...(hasLifecycle ? [event.lifecycle] : []),
      ...cases.map((key) => trace.attributes?.[key]), ...extra.map((key) => event.attributes?.[key])].map(cell).join(","));
  }
  return {
    csv: lines.join("\n") + "\n",
    columns: {caseColumn: CASE, activityColumn: ACTIVITY, timestampColumn: TIME,
      ...(hasResource ? {resourceColumn: RESOURCE} : {}), ...(hasLifecycle ? {lifecycleColumn: LIFECYCLE} : {})},
  };
}

/** "orders.xes.gz" -> "orders (times read).csv" */
export function textTimesName(dataset: string): string {
  return `${dataset.replace(/\.(xes|csv|json)(\.gz)?$/i, "")} (times read).csv`;
}
