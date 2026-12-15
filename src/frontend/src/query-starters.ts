import type { QueryEngine } from "./log-query";

/** The event table columns that hold each log role, read from the column names alone. */
export interface QueryRoles { case?: string; activity?: string; timestamp?: string; resource?: string; }

const ROLE_NAMES: Array<[keyof QueryRoles, string[], RegExp]> = [
  ["case", ["case:concept:name", "case_id", "case"], /^(case ?id|case ?concept ?name|case ?number|caseid|trace ?id|process ?instance( ?id)?|instance ?id|ticket( ?id)?|fall( ?id)?|vorgang( ?id)?)$/i],
  ["activity", ["concept:name", "activity"], /^(activity( ?name| ?label)?|event( ?name)?|task( ?name)?|action|step|operation|aktivit(ae|ä)t|t(ae|ä)tigkeit)$/i],
  ["timestamp", ["time:timestamp", "timestamp"], /^((complete|end|event|start) ?(timestamp|time)|timestamp|date ?time|time|date|completion ?time|zeitstempel|datum)$/i],
  ["resource", ["org:resource", "resource"], /^(resource|user( ?name)?|performer|originator|employee|agent|actor|ressource|bearbeiter|mitarbeiter)$/i],
];

/** Finds the case, activity, timestamp and resource columns: XES names first, then common CSV headers such as "Case ID". */
export function queryRoles(columns: readonly string[], hidden?: string): QueryRoles {
  const roles: QueryRoles = {}; const taken = new Set<string>(hidden ? [hidden] : []);
  for (const [role, exact, pattern] of ROLE_NAMES) {
    const name = exact.find(candidate => columns.includes(candidate) && !taken.has(candidate))
      ?? columns.find(candidate => !taken.has(candidate) && pattern.test(candidate.replace(/[_:.-]+/g, " ").trim()));
    if (name !== undefined) { roles[role] = name; taken.add(name); }
  }
  return roles;
}

export const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const quoteText = (value: string) => `'${value.replace(/'/g, "''")}'`;

// Days between the first and last timestamp, for SQLite's julianday or DuckDB's timestamps.
function days(engine: QueryEngine, timestamp: string): string {
  const t = quoteName(timestamp);
  return engine === "sqlite"
    ? `ROUND(julianday(MAX(${t})) - julianday(MIN(${t})), 2)`
    : `ROUND(epoch(MAX(CAST(${t} AS TIMESTAMPTZ)) - MIN(CAST(${t} AS TIMESTAMPTZ))) / 86400.0, 2)`;
}

export interface QueryStarter { id: string; label: string; sql: string; }

/** Ready-made questions over the loaded log, each a query the user can read and edit afterwards. */
export function starterQuestions(roles: QueryRoles, table: string, engine: QueryEngine, indexColumn: string): QueryStarter[] {
  const from = quoteName(table); const list: QueryStarter[] = [];
  const { case: c, activity: a, timestamp: t, resource: r } = roles;
  if (a) list.push({ id: "activities", label: "How often each activity happens", sql: `SELECT ${quoteName(a)} AS activity, COUNT(*) AS events${c ? `, COUNT(DISTINCT ${quoteName(c)}) AS cases` : ""}\nFROM ${from}\nGROUP BY 1\nORDER BY events DESC` });
  if (c && t) list.push({ id: "longest", label: "Which cases take longest", sql: `SELECT ${quoteName(c)} AS "case", COUNT(*) AS events, MIN(${quoteName(t)}) AS started, MAX(${quoteName(t)}) AS ended, ${days(engine, t)} AS days\nFROM ${from}\nGROUP BY 1\nORDER BY days DESC` });
  if (r) list.push({ id: "resources", label: "Who does the most work", sql: `SELECT ${quoteName(r)} AS resource, COUNT(*) AS events${c ? `, COUNT(DISTINCT ${quoteName(c)}) AS cases` : ""}${a ? `, COUNT(DISTINCT ${quoteName(a)}) AS activities` : ""}\nFROM ${from}\nGROUP BY 1\nORDER BY events DESC` });
  if (c && a) list.push({ id: "ends", label: "How cases end", sql: `SELECT last_activity, COUNT(*) AS cases\nFROM (SELECT ${quoteName(c)} AS case_id, ${quoteName(a)} AS last_activity, ROW_NUMBER() OVER (PARTITION BY ${quoteName(c)} ORDER BY ${t ? `${quoteName(t)} DESC, ` : ""}${quoteName(indexColumn)} DESC) AS position FROM ${from})\nWHERE position = 1\nGROUP BY 1\nORDER BY cases DESC` });
  return list;
}

/** Every event of the cases that contain (or lack) an activity: a result that opens as a new log. */
export function casesWithActivitySql(roles: QueryRoles, table: string, activity: string, without = false): string | null {
  if (!roles.case || !roles.activity) return null;
  const c = quoteName(roles.case);
  return `SELECT *\nFROM ${quoteName(table)}\nWHERE ${c} ${without ? "NOT IN" : "IN"} (SELECT ${c} FROM ${quoteName(table)} WHERE ${quoteName(roles.activity)} = ${quoteText(activity)})`;
}

/** Every event of the cases whose first-to-last span is longer than the given days. */
export function longCasesSql(roles: QueryRoles, table: string, engine: QueryEngine, minimumDays: number): string | null {
  if (!roles.case || !roles.timestamp || !Number.isFinite(minimumDays)) return null;
  const c = quoteName(roles.case);
  return `SELECT *\nFROM ${quoteName(table)}\nWHERE ${c} IN (SELECT ${c} FROM ${quoteName(table)} GROUP BY ${c} HAVING ${days(engine, roles.timestamp)} > ${minimumDays})`;
}

/** Query cells for reading: long float tails such as 167.81999999999999 shortened, everything else as the engine gave it. */
export function readableCell(value: unknown, fallback: (value: never) => string): string {
  if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value)) return String(Number(value.toPrecision(6)));
  return fallback(value as never);
}

/** "receipt.xes" becomes "receipt - query.xes", so the opened log says where it came from. */
export function queryLogName(dataset: string | undefined, extension: "xes" | "json"): string {
  const base = (dataset ?? "").replace(/\.(xes|csv|json|gz|xes\.gz|csv\.gz)$/i, "").replace(/\.(xes|csv)$/i, "").trim();
  return `${base || "log"} - query.${extension}`;
}
