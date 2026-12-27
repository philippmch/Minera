// The open log as an event CSV for the Event streams tool (round KL): any
// opened log (XES included) replays as a stream, events in time order.
import { requestLogQuery, requestLogQuerySchema, type QueryCell } from "./log-query";
import { cubeLogRoles } from "./process-cube-log";
import { nextTurn } from "./slices";

const ROWS_AN_ANSWER = 1_000_000, ROWS_A_TURN = 50_000;

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

function csvCell(cell: QueryCell): string {
  if (cell === null || cell === undefined) return "";
  const text = typeof cell === "object" ? JSON.stringify(cell) : String(cell);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

/** case_id, activity, timestamp (and resource) of every event of the open log, ordered by time. */
export async function openLogEventCsv(signal?: AbortSignal): Promise<File> {
  const schema = await requestLogQuerySchema(signal, true);
  const roles = cubeLogRoles(schema.columns, schema.roles);
  if (!roles || !roles.activityColumn) throw new Error("Could not tell which columns of the open log hold the case IDs and activities.");
  const select = [`CAST(${quote(roles.caseColumn)} AS TEXT)`, `CAST(${quote(roles.activityColumn)} AS TEXT)`];
  const header = ["case_id", "activity"];
  if (roles.timestampColumn) { select.push(quote(roles.timestampColumn)); header.push("timestamp"); }
  if (roles.resourceColumn) { select.push(`CAST(${quote(roles.resourceColumn)} AS TEXT)`); header.push("resource"); }
  const order = roles.timestampColumn
    ? `${quote(roles.timestampColumn)}, ${quote(schema.event_index_column)}`
    : quote(schema.event_index_column);
  const sql = `SELECT ${select.join(", ")} FROM dataframe ORDER BY ${order}`;
  // Round ON: an answer holds up to a million rows, so a larger log comes in several.
  const parts = [`${header.join(",")}\n`];
  for (let from = 0; from === 0 || from < schema.event_count; from += ROWS_AN_ANSWER) {
    const left = Math.max(1, schema.event_count - from), limit = Math.min(ROWS_AN_ANSWER, left);
    const result = await requestLogQuery(schema, "sqlite", left > ROWS_AN_ANSWER || from ? `${sql} LIMIT ${limit} OFFSET ${from}` : sql, limit, signal, true);
    for (let at = 0; at < result.rows.length; at += ROWS_A_TURN) {
      if (at) { await nextTurn(); signal?.throwIfAborted(); }
      let text = "";
      for (const row of result.rows.slice(at, at + ROWS_A_TURN)) text += `${row.map(csvCell).join(",")}\n`;
      parts.push(text);
    }
  }
  const name = (schema.dataset ?? "open log").replace(/\.(xes(\.gz)?|csv|json|jsonocel|gz)$/i, "") + " (events).csv";
  return new File(parts, name, { type: "text/csv" });
}

/**
 * The open log's own footprints (activities, start and end activities,
 * sequence and parallel pairs from its directly-follows graph) as the
 * streaming footprint fields, so a replay checks the stream against the
 * behavior of the log instead of a placeholder model.
 */
export function logFootprintFields(data: { activities: { name: string; start_count: number; end_count: number }[]; edges: { source: number; target: number; count: number }[] }): { activities: string; starts: string; ends: string; sequence: string; parallel: string } {
  const names = data.activities.map((activity) => activity.name);
  const pairs = new Set<string>();
  for (const edge of data.edges) if (edge.source >= 0 && edge.target >= 0 && edge.count > 0) pairs.add(edge.source + ">" + edge.target);
  const sequence: [string, string][] = [];
  const parallel: [string, string][] = [];
  for (const key of pairs) {
    const [a, b] = key.split(">").map(Number);
    // As pm4py's footprints: a pair seen both ways (a self-loop too) is
    // parallel in both orders, any other directly-follows pair is a sequence.
    if (pairs.has(b + ">" + a)) parallel.push([names[a], names[b]]);
    else sequence.push([names[a], names[b]]);
  }
  return {
    activities: JSON.stringify(names),
    starts: JSON.stringify(data.activities.filter((activity) => activity.start_count > 0).map((activity) => activity.name)),
    ends: JSON.stringify(data.activities.filter((activity) => activity.end_count > 0).map((activity) => activity.name)),
    sequence: JSON.stringify(sequence),
    parallel: parallel.length ? JSON.stringify(parallel) : "",
  };
}

/** The headline numbers of a streaming run, for the top of its result. */
export function streamingKpis(result: { family: string } & Record<string, unknown>): { label: string; value: number }[] {
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const size = (value: unknown) => (Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0);
  switch (result.family) {
    case "STREAMING_DFG":
      return [{ label: "events", value: count(result.events) }, { label: "activities", value: size(result.activities) }, { label: "directly-follows pairs", value: size(result.graph) }, { label: "cases still open", value: size(result.open_cases) }];
    case "STREAMING_FOOTPRINTS": {
      const cases = Array.isArray(result.cases) ? result.cases as { deviations?: number }[] : [];
      return [{ label: "events", value: count(result.total_events_processed) }, { label: "deviations", value: count(result.total_deviations) }, { label: "cases with deviations", value: cases.filter((item) => count(item.deviations) > 0).length }, { label: "cases", value: cases.length }];
    }
    case "STREAMING_TEMPORAL": {
      const deviations = result.deviations && typeof result.deviations === "object" ? Object.values(result.deviations as Record<string, unknown[]>) : [];
      return [{ label: "events", value: count(result.total_events_processed) }, { label: "deviations", value: count(result.total_deviations) }, { label: "cases with deviations", value: deviations.filter((list) => Array.isArray(list) && list.length > 0).length }, { label: "cases", value: size(result.cases) }];
    }
    case "STREAMING_TBR":
      return [{ label: "events", value: count(result.total_events_processed) }, { label: "missing tokens", value: count(result.total_missing) }, { label: "cases", value: size(result.cases) }];
    default:
      return [];
  }
}
