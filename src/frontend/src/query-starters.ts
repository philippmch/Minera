import type { QueryCell, QueryEngine } from "./log-query";
import { stepSpelling } from "./step-names";

/** The event table columns that hold each log role, read from the column names alone. */
export interface QueryRoles { case?: string; activity?: string; timestamp?: string; resource?: string; }

const ROLE_NAMES: Array<[keyof QueryRoles, string[], RegExp]> = [
  ["case", ["case:concept:name", "case_id", "case"], /^(case ?id|case ?concept ?name|case ?number|caseid|trace ?id|process ?instance( ?id)?|instance ?id|ticket( ?id)?|fall( ?id)?|vorgang( ?id)?)$/i],
  ["activity", ["concept:name", "activity"], /^(activity( ?name| ?label)?|event( ?name)?|task( ?name)?|action|step|operation|aktivit(ae|ä)t|t(ae|ä)tigkeit)$/i],
  ["timestamp", ["time:timestamp", "timestamp"], /^((complete|end|event|start) ?(timestamp|time)|timestamp|date ?time|time|date|completion ?time|zeitstempel|datum)$/i],
  ["resource", ["org:resource", "resource"], /^(resource|user( ?name)?|performer|originator|employee|agent|actor|ressource|bearbeiter|mitarbeiter)$/i],
];

/** Finds the case, activity, timestamp and resource columns: those the log was opened with, XES names, then common CSV headers such as "Case ID". */
export function queryRoles(columns: readonly string[], hidden?: string, known?: Partial<Record<keyof QueryRoles, string>>): QueryRoles {
  const roles: QueryRoles = {}; const taken = new Set<string>(hidden ? [hidden] : []);
  // Round LM-C47: the columns the log was opened with come first ("Auftrag", "Beginn"), when the table has them.
  for (const [role] of ROLE_NAMES) { const name = known?.[role]; if (name && columns.includes(name) && !taken.has(name)) { roles[role] = name; taken.add(name); } }
  for (const [role, exact, pattern] of ROLE_NAMES) {
    if (roles[role] !== undefined) continue;
    const name = exact.find(candidate => columns.includes(candidate) && !taken.has(candidate))
      ?? columns.find(candidate => !taken.has(candidate) && pattern.test(candidate.replace(/[_:.-]+/g, " ").trim()));
    if (name !== undefined) { roles[role] = name; taken.add(name); }
  }
  return roles;
}

export const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** The query with a column's name put at the cursor: a comma after another
 * column's name, a space after a word, so that names clicked one after the
 * other read as a list. */
export function withColumn(sql: string, start: number, end: number, name: string): { sql: string; cursor: number } {
  let before = sql.slice(0, start);
  if (/"\s*$/.test(before) && !/\b(from|join)\s+"[^"]*"\s*$/i.test(before)) before = `${before.trimEnd()}, `;
  else if (/[\w"]$/.test(before)) before += " ";
  const after = sql.slice(end);
  return { sql: before + name + (/^[\w"]/.test(after) ? " " : "") + after, cursor: before.length + name.length };
}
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

/** Round LM-C47: a value of a column as the value list shows it, with the cases (or events) that hold it. */
export interface QueryValue { value: string | number | boolean | null; text: string; count: number; }

/** Round LM-C47: the columns whose values the "Keep cases where" row offers: not the event index, case id or times. */
export function valueColumns(columns: readonly string[], roles: QueryRoles, indexColumn: string): string[] {
  const timeLike = (name: string) => ["time:timestamp", "start_timestamp", "time:start"].includes(name) || TIME_NAME.test(name.replace(/[_:.-]+/g, " ").trim()) || ROLE_NAMES[2][2].test(name.replace(/[_:.-]+/g, " ").trim());
  return columns.filter((name) => name !== indexColumn && name !== roles.case && name !== roles.timestamp && !timeLike(name));
}
// A step's start or end time ("Beginn", "start_time"): each of its values is its own moment, nothing to pick from.
const TIME_NAME = /^(start|begin|beginn|end|ende|started|ended|finished)( ?(time|timestamp|date|zeit|datum|at))?$|^time ?start$/i;

/** Round LM-C47: every value of a column with the cases holding it (events without a case column), most first. */
export function columnValuesSql(roles: QueryRoles, table: string, column: string): string {
  const count = roles.case ? `COUNT(DISTINCT ${quoteName(roles.case)})` : "COUNT(*)";
  return `SELECT ${quoteName(column)} AS value, ${count} AS ${roles.case ? "cases" : "events"}\nFROM ${quoteName(table)}\nGROUP BY 1\nORDER BY 2 DESC, 1`;
}

/** Round LM-C47: the value list read from that query's rows (lists and records, which no filter compares, left out). */
export function queryValues(rows: readonly (readonly QueryCell[])[]): QueryValue[] {
  const values: QueryValue[] = [];
  for (const [value, count] of rows) {
    if (value !== null && typeof value === "object") continue;
    values.push({ value, text: value === null ? "(empty)" : readableCell(value, String), count: Number(count) || 0 });
  }
  return values;
}

/** Round LM-C47: a value as an SQL literal: text quoted, numbers as they are, true/false as the engine writes them. */
export function sqlLiteral(value: string | number | boolean, engine: QueryEngine): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return engine === "sqlite" ? (value ? "1" : "0") : value ? "TRUE" : "FALSE";
  return quoteText(value);
}

/**
 * Round LM-C47: every event of the cases where the column holds one of the values (or none of them), a result that
 * opens as a new log; without a case column, the events themselves. An empty value is matched by IS NULL.
 */
export function casesWithValuesSql(roles: QueryRoles, table: string, engine: QueryEngine, column: string, values: readonly (string | number | boolean | null)[], without = false): string | null {
  if (!values.length) return null;
  const col = quoteName(column), given = values.filter((value): value is string | number | boolean => value !== null);
  const tests = [...(given.length ? [given.length === 1 ? `${col} = ${sqlLiteral(given[0], engine)}` : `${col} IN (${given.map((value) => sqlLiteral(value, engine)).join(", ")})`] : []),
    ...(given.length < values.length ? [`${col} IS NULL`] : [])];
  const test = tests.join(" OR ");
  if (!roles.case) return `SELECT *\nFROM ${quoteName(table)}\nWHERE ${without ? `NOT (${test})` : test}`;
  const c = quoteName(roles.case);
  return `SELECT *\nFROM ${quoteName(table)}\nWHERE ${c} ${without ? "NOT IN" : "IN"} (SELECT ${c} FROM ${quoteName(table)} WHERE ${test})`;
}

/**
 * Round LM-C47: the other values that look like the picked one written differently ("nord", "NORD" beside "Nord"),
 * compared as the lookalike notes compare values; numbers, dates and empty cells are never alike.
 */
export function valueLookalikes(values: readonly QueryValue[], picked: QueryValue | undefined): QueryValue[] {
  const plain = (value: QueryValue) => typeof value.value === "string" && !/^[\s\d.,:;+\-/T]*$/u.test(value.value);
  if (!picked || !plain(picked)) return [];
  const key = stepSpelling(picked.value as string);
  return values.filter((value) => value !== picked && plain(value) && stepSpelling(value.value as string) === key);
}

/** Round LM-C47: the roles the open log was read with (its source selectors), for `queryRoles`. */
export function sessionQueryRoles(data: { active_source?: { source_selectors?: Partial<Record<string, unknown>> } } | null | undefined): Partial<Record<keyof QueryRoles, string>> {
  const selectors = data?.active_source?.source_selectors ?? {};
  const text = (key: string) => { const value = selectors[key]; return typeof value === "string" && value.trim() !== "" ? value : undefined; };
  return { case: text("case_id_key"), activity: text("activity_key"), timestamp: text("timestamp_key"), resource: text("resource_key") };
}

/** Round LM-C48: what "between two days" looks at: the case's first event, its last, or any day it was open. */
export type CaseTimeFrame = "start" | "end" | "open";

/** Round LM-C48: a time column's day as written on the log's own clock ("2024-03-01" of "2024-03-01T11:13:00+01:00"). */
const dayOf = (expression: string) => `substr(CAST(${expression} AS TEXT), 1, 10)`;

/** Round LM-C48: the first and last day of the log's time column, for the time frame's defaults. */
export function logDaysSql(roles: QueryRoles, table: string): string | null {
  if (!roles.timestamp) return null;
  const t = quoteName(roles.timestamp);
  return `SELECT ${dayOf(`MIN(${t})`)} AS first_day, ${dayOf(`MAX(${t})`)} AS last_day\nFROM ${quoteName(table)}\nWHERE ${t} IS NOT NULL AND ${t} <> ''`;
}

/** Round LM-C48: a day typed as YYYY-MM-DD (what a date input gives), or null. */
export function queryDay(text: string): string | null {
  const day = text.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * Round LM-C48: every event of the cases that start (or end, or are open) between two days, both included, on the
 * log's own clock; either day may be left empty. Without a case column, the events on those days.
 */
export function casesInTimeFrameSql(roles: QueryRoles, table: string, from: string, to: string, frame: CaseTimeFrame = "start"): string | null {
  if (!roles.timestamp) return null;
  const low = queryDay(from), high = queryDay(to);
  if ((from.trim() && !low) || (to.trim() && !high) || (!low && !high)) return null;
  const t = quoteName(roles.timestamp), from_ = quoteName(table);
  const bounds = (expression: string, side: "low" | "high" | "both") => [
    ...(low && side !== "high" ? [`${expression} >= ${quoteText(low)}`] : []),
    ...(high && side !== "low" ? [`${expression} <= ${quoteText(high)}`] : [])];
  if (!roles.case) return `SELECT *\nFROM ${from_}\nWHERE ${bounds(dayOf(t), "both").join(" AND ")}`;
  const c = quoteName(roles.case);
  const tests = frame === "open"
    ? [...bounds(dayOf(`MAX(${t})`), "low"), ...bounds(dayOf(`MIN(${t})`), "high")]
    : bounds(dayOf(`${frame === "start" ? "MIN" : "MAX"}(${t})`), "both");
  return `SELECT *\nFROM ${from_}\nWHERE ${c} IN (${timeFrameCases(c, t, from_, tests)})`;
}

const timeFrameCases = (c: string, t: string, from: string, tests: string[]) => `SELECT ${c} FROM ${from} WHERE ${t} IS NOT NULL AND ${t} <> '' GROUP BY ${c} HAVING ${tests.join(" AND ")}`;

/** Round LM-C48: how many cases (or events) `casesInTimeFrameSql` keeps, for the row to say before it runs. */
export function timeFrameCountSql(roles: QueryRoles, table: string, from: string, to: string, frame: CaseTimeFrame = "start"): string | null {
  const sql = casesInTimeFrameSql(roles, table, from, to, frame);
  if (!sql || !roles.timestamp) return null;
  if (!roles.case) return sql.replace(/^SELECT \*/, "SELECT COUNT(*) AS events");
  const inner = sql.slice(sql.indexOf(" IN (") + 5, -1);
  return `SELECT COUNT(*) AS cases\nFROM (${inner})`;
}

const inner = (sql: string) => sql.trim().replace(/;+\s*$/, "");
/** Round QN: how many cases a query's events are of, and which: what a list of events is about, and what can be kept on every view. */
export const casesFoundSql = (sql: string, caseColumn: string): string => `SELECT COUNT(DISTINCT ${quoteName(caseColumn)}) AS cases\nFROM (${inner(sql)}\n)`;
export const caseIdsFoundSql = (sql: string, caseColumn: string): string => `SELECT DISTINCT ${quoteName(caseColumn)} AS id\nFROM (${inner(sql)}\n)`;
