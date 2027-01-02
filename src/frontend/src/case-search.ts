// Round LM-C54: the Event log's search reads several words and a column's
// value. One word found the cases with it anywhere (LM-C53), but "VPN high"
// found nothing (no value holds both words), and "VPN" found the tickets whose
// category is VPN and also those whose note or group mentions it. Now each
// word must be found (in any order), "quoted words" are one phrase, a word
// with a minus in front must not be found, and a column's name with a colon
// reads that column alone: "Category: VPN", "Assignment Group: Service Desk",
// "Priority: P1", "Amount > 1000", "Duration > 5d", "Events >= 10",
// "Step: Reopened", "Resource: Dan Evans", the file's own names ("Agent: Dan")
// too. What the search understood is written under it, so "Categry: VPN"
// finding nothing says that no column has that name.

import type { Trace } from "./types";
import type { StartSource } from "./step-durations";
import type { LogColumnNames } from "./log-csv";
import { caseSpan, eventTimes } from "./attribute-breakdown";
import { stepsBetween } from "./case-table";
import { cellAt, cellIn, eventsIn, firstStamp, leanLog, LeanTrace, stepsIn, tellTexts, testedOnce, type LeanCases } from "./lean-cases";
import { timeLike, wallInputText, wallInputWithOffset, type LogClock } from "./log-clock";
import { wallClockMs } from "./sheet-export";
import type { FilterOptions } from "./api";
import { JUST_BESIDE, type CaseCondition } from "./case-conditions";
import { caseConditionWords } from "./filter-summary";

export type QueryColumn =
  | { kind: "case-id" } | { kind: "activity" } | { kind: "resource" } | { kind: "duration" } | { kind: "events" }
  | { kind: "started" } | { kind: "ended" }
  | { kind: "attribute"; key: string }
  /** Round LM-C373: what the reader and colleagues wrote on the case, whom it was given to, and whether it is settled. */
  | { kind: "note" } | { kind: "for" } | { kind: "settled" }
  /** Round LM-C55: the time from one step to another ("Triage → Resolved > 2d"), the steps lower-cased. */
  | { kind: "between"; from: string; to: string };

export type QueryOp = ":" | "=" | "!=" | ">" | ">=" | "<" | "<=";

export type PlainTerm =
  | { kind: "text"; text: string; not: boolean }
  | { kind: "column"; column: QueryColumn; name: string; op: QueryOp; value: string; not: boolean;
      /** The value is a whole value of the column (any case): matched as it is, not as a part ("P1" is not "P10"). */
      whole: boolean;
      /** The value as a number (a count, an amount) or, for Duration, as seconds; null when it is none. */
      number: number | null;
      /** Started / Ended: the day, month or year typed, as wall-clock ms [from, to). */
      period?: readonly [number, number] | null };

export type QueryTerm = PlainTerm
  /** Round LM-C375, of a search in words (case-words.ts): one of several is enough ("in Elm Park or Northgate"), or all of them together. */
  | { kind: "any"; terms: QueryTerm[]; not: boolean } | { kind: "all"; terms: QueryTerm[]; not: boolean }
  /** How often a step is done ("no access more than once"), the steps lower-cased as in "between". */
  | { kind: "times"; step: string; op: QueryOp; number: number; not: boolean }
  /** The step a case begins or ends with. */
  | { kind: "first"; step: string; not: boolean } | { kind: "last"; step: string; not: boolean }
  /** One step at some time after another, or as the very next. */
  | { kind: "follows"; step: string; other: string; directly: boolean; not: boolean }
  /** A step done by a person, or in a period. */
  | { kind: "on"; step: string; by?: string; op?: QueryOp; period?: readonly [number, number]; value: string; not: boolean }
  /** A column without a value in all of the case. */
  | { kind: "blank"; key: string; not: boolean }
  /** A date in a column lies where asked ("Target date in March"): these of its values do. */
  | { kind: "among"; key: string; name: string; values: readonly string[]; op: QueryOp; value: string; not: boolean }
  /** How many people work on a case. */
  | { kind: "people"; op: QueryOp; number: number; not: boolean }
  /** What is known of a case beside its rows (CaseQueryContext.states): it goes on, or is late. */
  | { kind: "state"; state: CaseState; not: boolean };
export type CaseState = "open" | "late";

export interface ParsedCaseQuery<Term extends QueryTerm = QueryTerm> {
  terms: Term[];
  /** Names written before a colon that are no column of the log ("Categry: VPN"). */
  unknown: string[];
}

/** A column the search can read, as typed (any case) and what it reads. */
export interface QueryColumnName { name: string; column: QueryColumn }

const BUILT_IN: ReadonlyArray<QueryColumnName> = [
  { name: "Case ID", column: { kind: "case-id" } }, { name: "Case", column: { kind: "case-id" } }, { name: "ID", column: { kind: "case-id" } },
  { name: "Activity", column: { kind: "activity" } }, { name: "Step", column: { kind: "activity" } },
  { name: "Resource", column: { kind: "resource" } },
  { name: "Duration", column: { kind: "duration" } }, { name: "Events", column: { kind: "events" } },
  { name: "Started", column: { kind: "started" } }, { name: "Ended", column: { kind: "ended" } },
];

/** Round LM-C373: what people say of the cases beside the log (case-notes.ts, case-review.ts). */
export interface BesideCases { notes: ReadonlyMap<string, string>; reviews: ReadonlyMap<string, { who?: string; done?: boolean }>; }
/** Their names; the second where the log has a column of the first. */
const BESIDE: ReadonlyArray<readonly [kind: "note" | "for" | "settled", ...names: string[]]> = [["note", "Note", "Note on the case"], ["for", "For", "Given to"], ["settled", "Settled", "Settled here"]];
/** What the search calls one of them in this log. */
export const besideName = (columns: readonly QueryColumnName[], kind: "note" | "for" | "settled"): string => columns.find(({ column }) => column.kind === kind)?.name ?? BESIDE.find(([own]) => own === kind)![1];

/**
 * The names the search reads before a colon: the log's case and event columns (first), the file's own names of its
 * case, activity and resource columns ("Ticket ID", "Action", "Agent"), then Case ID, Activity / Step, Resource,
 * Duration and Events.
 */
export function queryColumnNames(traces: readonly Trace[], names?: LogColumnNames | null, beside = false): QueryColumnName[] {
  const out: QueryColumnName[] = [], seen = new Set<string>();
  const add = (name: string, column: QueryColumn) => {
    const lower = name.trim().toLowerCase();
    if (!lower || seen.has(lower)) return;
    seen.add(lower);
    out.push({ name, column });
  };
  for (const trace of traces) for (const key in trace.attributes ?? {}) add(key, { kind: "attribute", key });
  const eventKeys = new Set<string>(), lean = leanLog(traces);
  // Round NT: a big log's cases know which columns their events have: asking each of 3 million events held the page for 0.8 s.
  if (lean) for (const key of lean.columnEvents().keys()) add(key, { kind: "attribute", key });
  else for (const trace of traces) for (const event of trace.events) {
    const attributes = event.attributes;
    if (attributes) for (const key in attributes) if (!eventKeys.has(key)) { eventKeys.add(key); add(key, { kind: "attribute", key }); }
  }
  if (names?.case_id) add(names.case_id, { kind: "case-id" });
  if (names?.activity) add(names.activity, { kind: "activity" });
  if (names?.resource) add(names.resource, { kind: "resource" });
  for (const entry of BUILT_IN) add(entry.name, entry.column);
  if (beside) for (const [kind, ...own] of BESIDE) { const name = own.find((candidate) => !seen.has(candidate.toLowerCase())); if (name) add(name, { kind }); }
  return out;
}

const OPS: readonly QueryOp[] = [">=", "<=", "!=", ">", "<", "=", ":"];

/** The values of a column in the log, lower-cased (for "Assignment Group: Service Desk" read as one value). */
export type ColumnValues = (column: QueryColumn) => ReadonlySet<string>;

/**
 * Tells the values an attribute or the resource has in the cases, in the order they come up; a value may be told more than
 * once. Round NY: a big log's are few numbers, not 3 million events: a search by a column held the page for over a second.
 */
function tellValues(traces: readonly Trace[], column: QueryColumn, tell: (value: string) => void): void {
  if (column.kind !== "resource" && column.kind !== "attribute") return;
  const key = column.kind === "attribute" ? column.key : null, log = leanLog(traces);
  const own = (trace: Trace) => { const value = key === null ? null : trace.attributes?.[key]; if (value) tell(value); };
  if (log) {
    for (const trace of traces) own(trace);
    const marks = log.marks(key);
    if (marks) tellTexts(marks, tell);
    return;
  }
  for (const trace of traces) {
    own(trace);
    for (const event of trace.events) { const value = key === null ? event.resource : cellAt(event, key); if (value) tell(value); }
  }
}

/** Round LM-C375: the values of a column as the log spells them, at most `most` of them (one more where there are more). */
export function spelledValues(traces: readonly Trace[], column: QueryColumn, most: number): string[] {
  const found = new Set<string>();
  tellValues(traces, column, (value) => { if (found.size <= most && value) found.add(value); });
  return [...found];
}

/** Every value of `column` in `traces`, lower-cased. */
export function columnValues(traces: readonly Trace[], activities: readonly string[], beside?: BesideCases): ColumnValues {
  const cache = new Map<string, Set<string>>();
  return (column) => {
    const id = column.kind === "attribute" ? `a:${column.key}` : column.kind;
    let values = cache.get(id);
    if (values) return values;
    values = new Set<string>();
    if (column.kind === "activity") for (const name of activities) values.add(name.toLowerCase());
    else if (column.kind === "case-id") for (const trace of traces) values.add(trace.case_id.toLowerCase());
    else if (column.kind === "for") { for (const { who } of beside?.reviews.values() ?? []) if (who) values.add(who.toLowerCase()); }
    else tellValues(traces, column, (value) => values!.add(value.toLowerCase()));
    cache.set(id, values);
    return values;
  };
}

/** A number as people type it: "1000", "-2.5", "1,5" (a decimal comma), "1,234.50". */
export function queryNumber(text: string): number | null {
  const trimmed = text.trim();
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (/^[+-]?\d+,\d+$/.test(trimmed)) return Number(trimmed.replace(",", "."));
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed.replace(/,/g, ""));
  return null;
}

const DURATION_UNITS: ReadonlyArray<[RegExp, number]> = [
  [/^(?:s|sec|secs|seconds?)$/, 1], [/^(?:m|min|mins|minutes?)$/, 60], [/^(?:h|hr|hrs|hours?)$/, 3600],
  [/^(?:d|days?)$/, 86400], [/^(?:w|wk|wks|weeks?)$/, 604800],
];

/** "5d", "3 days", "12h", "90 min", "2w" as seconds; a bare number is hours. Null when it reads as none. */
export function queryDuration(text: string): number | null {
  const match = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*([a-z]*)\s*$/i.exec(text);
  if (!match) return null;
  const amount = Number(match[1].replace(",", "."));
  if (!match[2]) return amount * 3600;
  const unit = DURATION_UNITS.find(([pattern]) => pattern.test(match[2].toLowerCase()));
  return unit ? amount * unit[1] : null;
}

// Round LM-C57: months and quarters in words ("February 2025", "Feb 2025", "Februar 2025", "Q1 2025", "2/2025",
// "18 Feb 2025", "Feb 18, 2025", "18.02.2025"), and a month or quarter without a year ("February", "Q1") read as
// the last one the log reached.
const MONTH_NAMES: ReadonlyArray<readonly string[]> = [
  ["january", "jan", "januar", "jänner", "janvier", "enero", "gennaio"], ["february", "feb", "februar", "février", "fevrier", "febrero", "febbraio"],
  ["march", "mar", "märz", "maerz", "mrz", "mars", "marzo"], ["april", "apr", "avril", "abril", "aprile"],
  ["may", "mai", "mayo", "maggio"], ["june", "jun", "juni", "juin", "junio", "giugno"],
  ["july", "jul", "juli", "juillet", "julio", "luglio"], ["august", "aug", "août", "aout", "agosto"],
  ["september", "sep", "sept", "septembre", "septiembre", "settembre"], ["october", "oct", "oktober", "okt", "octobre", "octubre", "ottobre"],
  ["november", "nov", "novembre", "noviembre"], ["december", "dec", "dezember", "dez", "décembre", "decembre", "diciembre", "dicembre"],
];

/** The month (1-12) a word names ("Feb", "February", "Februar", "feb."), or null. */
export function monthNamed(word: string): number | null {
  const lower = word.toLowerCase().replace(/[.,]$/, "");
  if (lower.length < 3) return null;
  const index = MONTH_NAMES.findIndex((names) => names.includes(lower));
  return index < 0 ? null : index + 1;
}

/** Whether a day exists in its month ("2025-02-30" does not). */
const realDay = (year: number, month: number, day: number) => day >= 1 && new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;

/** [from, to) of a month, or of `months` months from it. */
const monthSpan = (year: number, month: number, months = 1): readonly [number, number] => [Date.UTC(year, month - 1, 1), Date.UTC(year, month - 1 + months, 1)];

/**
 * The last `months`-long period starting in `month` that began at or before `latest` (wall-clock ms): "February"
 * in a log running to June 2025 is February 2025, in one running to January 2025 February 2024.
 */
function lastPeriod(month: number, months: number, latest: number | undefined): readonly [number, number] | null {
  if (latest === undefined || !Number.isFinite(latest)) return null;
  let year = new Date(latest).getUTCFullYear();
  if (Date.UTC(year, month - 1, 1) > latest) year--;
  return monthSpan(year, month, months);
}

/**
 * A day, month or year as people type it ("2025-02-18", "2025-02-18 14:00", "2025-02", "2025", and round LM-C57's
 * "February 2025", "Q1 2025", "18 Feb 2025", "18.02.2025", "February" alone) as wall-clock ms [from, to); null when it
 * reads as none. `latest` (the log's last time, wall-clock ms) gives a month or quarter without a year its year.
 */
export function queryPeriod(text: string, latest?: number): readonly [number, number] | null {
  const words = queryPeriodInWords(text.trim(), latest);
  if (words !== undefined) return words;
  const match = /^\s*(\d{4})(?:-(\d{1,2})(?:-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?)?)?\s*$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]), month = match[2] ? Number(match[2]) : null, day = match[3] ? Number(match[3]) : null;
  if (month !== null && (month < 1 || month > 12)) return null;
  if (day !== null && (day < 1 || day > 31)) return null;
  if (month === null) return [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1)];
  if (day === null) return [Date.UTC(year, month - 1, 1), Date.UTC(year, month, 1)];
  if (match[4] === undefined) return [Date.UTC(year, month - 1, day), Date.UTC(year, month - 1, day + 1)];
  const from = Date.UTC(year, month - 1, day, Number(match[4]), Number(match[5]));
  return [from, from + 60000];
}

/** Round LM-C57: the forms of queryPeriod in words; undefined when `text` is none of them (the ISO forms are tried next). */
function queryPeriodInWords(text: string, latest?: number): readonly [number, number] | null | undefined {
  const lower = text.toLowerCase().replace(/\s+/g, " ");
  let match: RegExpExecArray | null;
  // "Q1 2025", "2025 Q1", "2025-Q1", "Q1/2025", "Q1" (the last first quarter the log reached).
  if ((match = /^q([1-4])(?:[ /-]?(\d{4}))?$/.exec(lower)) || (match = /^(\d{4})[ /-]?q([1-4])$/.exec(lower))) {
    const [quarter, year] = /^q/.test(lower) ? [Number(match[1]), match[2]] : [Number(match[2]), match[1]];
    const month = (quarter - 1) * 3 + 1;
    return year ? monthSpan(Number(year), month, 3) : lastPeriod(month, 3, latest);
  }
  // "2/2025", "02/2025", "2025/02", "02.2025".
  if ((match = /^(\d{1,2})[/.](\d{4})$/.exec(lower))) { const month = Number(match[1]); return month >= 1 && month <= 12 ? monthSpan(Number(match[2]), month) : null; }
  if ((match = /^(\d{4})\/(\d{1,2})$/.exec(lower))) { const month = Number(match[2]); return month >= 1 && month <= 12 ? monthSpan(Number(match[1]), month) : null; }
  // "18.02.2025" (the day first, as written with dots), "2025/02/18".
  if ((match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(lower)) || (match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(lower))) {
    const [year, month, day] = match[1].length === 4 ? [Number(match[1]), Number(match[2]), Number(match[3])] : [Number(match[3]), Number(match[2]), Number(match[1])];
    if (month < 1 || month > 12 || !realDay(year, month, day)) return null;
    return [Date.UTC(year, month - 1, day), Date.UTC(year, month - 1, day + 1)];
  }
  const parts = lower.replace(/,/g, " ").split(" ").filter(Boolean);
  if (!parts.length || parts.length > 3 || !parts.some((part) => monthNamed(part) !== null)) return undefined;
  let month: number | null = null, year: number | null = null, day: number | null = null;
  for (const part of parts) {
    const named = monthNamed(part);
    if (named !== null && month === null) month = named;
    else if (/^\d{4}$/.test(part) && year === null) year = Number(part);
    else if (/^\d{1,2}(?:st|nd|rd|th|\.)?$/.test(part) && day === null) day = Number(part.replace(/\D+$/, ""));
    else return null;
  }
  if (month === null) return null;
  if (day === null) return year !== null ? monthSpan(year, month) : lastPeriod(month, 1, latest);
  if (year === null) {
    // "18 Feb": the last 18 February the log reached.
    const last = lastPeriod(month, 1, latest);
    if (!last) return null;
    year = new Date(last[0]).getUTCFullYear();
  }
  if (!realDay(year, month, day)) return null;
  return [Date.UTC(year, month - 1, day), Date.UTC(year, month - 1, day + 1)];
}

/** Whether `text` at `at` starts a column term: a known name, spaces, an operator. */
function columnAt(text: string, at: number, columns: readonly QueryColumnName[], steps?: ReadonlySet<string>): { entry: QueryColumnName; op: QueryOp; end: number } | null {
  const lower = text.toLowerCase();
  let best: { entry: QueryColumnName; op: QueryOp; end: number } | null = null;
  // Round LM-C55: "Triage → Resolved > 2d", "Triage to Resolved", "Triage -> Resolved": the time between two steps.
  if (steps?.size) {
    const stepAt = (position: number): Array<{ name: string; end: number }> => {
      const out: Array<{ name: string; end: number }> = [];
      for (const name of steps) {
        if (lower.startsWith(name, position)) out.push({ name, end: position + name.length });
        else if (text[position] === '"' && lower.startsWith(name + '"', position + 1)) out.push({ name, end: position + name.length + 2 });
      }
      return out;
    };
    for (const from of stepAt(at)) {
      const joint = /^\s*(?:→|->|\bto\b)\s*/i.exec(text.slice(from.end));
      if (!joint) continue;
      for (const to of stepAt(from.end + joint[0].length)) {
        let position = to.end;
        while (text[position] === " ") position++;
        const op = OPS.find((candidate) => text.startsWith(candidate, position));
        if (!op || op === "!=") continue;
        const name = text.slice(at, to.end).replace(/"/g, "");
        if (!best || name.length > best.entry.name.length) best = { entry: { name, column: { kind: "between", from: from.name, to: to.name } }, op, end: position + op.length };
      }
    }
    if (best) return best;
  }
  for (const entry of columns) {
    const name = entry.name.toLowerCase();
    let position: number;
    if (lower.startsWith(name, at)) position = at + name.length;
    // A quoted name: "Assignment Group": Network.
    else if (text[at] === '"' && lower.startsWith(name + '"', at + 1)) position = at + name.length + 2;
    else continue;
    while (text[position] === " ") position++;
    const op = OPS.find((candidate) => text.startsWith(candidate, position));
    if (!op) continue;
    if (!best || entry.name.length > best.entry.name.length) best = { entry, op, end: position + op.length };
  }
  return best;
}

/**
 * The search as terms: words and "quoted phrases" (each must be found; with a minus in front, must not), and column
 * terms ("Category: VPN", "Amount > 1000"). A column's value runs over several words when together they are a value
 * of that column ("Assignment Group: Service Desk"), else it is the next word or "quoted words".
 */
export function parseCaseQuery(query: string, columns: readonly QueryColumnName[], values?: ColumnValues,
  /** Round LM-C57: the log's last time (wall-clock ms), the year of "Started: February". */
  options: { latest?: number } = {}): ParsedCaseQuery<PlainTerm> {
  const terms: PlainTerm[] = [], unknown: string[] = [];
  let at = 0;
  const length = query.length;
  const steps = values?.({ kind: "activity" });
  const skipSpace = () => { while (at < length && /\s/.test(query[at])) at++; };
  const word = (): string => {
    if (query[at] === '"') {
      const close = query.indexOf('"', at + 1);
      const end = close < 0 ? length : close;
      const text = query.slice(at + 1, end);
      at = close < 0 ? length : close + 1;
      return text;
    }
    const start = at;
    while (at < length && !/\s/.test(query[at])) at++;
    return query.slice(start, at);
  };
  skipSpace();
  while (at < length) {
    let not = false;
    if (query[at] === "-" && at + 1 < length && /[\p{L}"]/u.test(query[at + 1])) { not = true; at++; }
    const column = columnAt(query, at, columns, steps);
    if (column) {
      at = column.end;
      skipSpace();
      let value: string;
      const { entry, op } = column;
      const kind = entry.column.kind;
      const numeric = kind === "duration" || kind === "between" || kind === "events" || kind === "started" || kind === "ended" || (op !== ":" && op !== "=" && op !== "!=");
      if (query[at] === '"' || numeric || !values) {
        const quoted = query[at] === '"';
        value = word();
        // "Started >= 2025-02-18 14:00": the time after the date belongs to it.
        const time = /^\s+(\d{1,2}:\d{2})(?=\s|$)/.exec(query.slice(at));
        if ((kind === "started" || kind === "ended") && time && /^\d{4}-\d{1,2}-\d{1,2}$/.test(value)) { value += ` ${time[1]}`; at += time[0].length; }
        // Round LM-C57: "Started: February 2025", "Started: Feb 18, 2025": the next words that make one date with it.
        else if ((kind === "started" || kind === "ended") && !quoted) {
          const rest = /^(\s+[^\s"]+)(\s+[^\s"]+)?/.exec(query.slice(at));
          for (const extra of rest ? [rest[0], rest[1]] : []) {
            if (extra && !columnAt(query, at + extra.search(/\S/), columns, steps) && queryPeriod(value + extra, options.latest)) { value += extra.replace(/\s+/g, " "); at += extra.length; break; }
          }
        }
      }
      else {
        // The longest run of the next words that is a whole value of the column; else the next word.
        const start = at, known = values(entry.column);
        const ends: number[] = [];
        let probe = at;
        for (let count = 0; count < 8 && probe < length; count++) {
          if (count > 0 && (query[probe] === '"' || query[probe] === "-" || columnAt(query, probe, columns, steps))) break;
          while (probe < length && !/\s/.test(query[probe])) probe++;
          ends.push(probe);
          while (probe < length && /\s/.test(query[probe])) probe++;
        }
        let chosen = ends[0] ?? at;
        for (let index = ends.length - 1; index > 0; index--) {
          if (known.has(query.slice(start, ends[index]).toLowerCase())) { chosen = ends[index]; break; }
        }
        value = query.slice(start, chosen);
        at = chosen;
      }
      const lower = value.toLowerCase();
      const whole = !numeric && !!values && values(entry.column).has(lower);
      const number = entry.column.kind === "duration" || entry.column.kind === "between" ? queryDuration(value) : queryNumber(value);
      const period = kind === "started" || kind === "ended" ? queryPeriod(value, options.latest) : undefined;
      if (value !== "") terms.push({ kind: "column", column: entry.column, name: entry.name, op, value, not, whole, number, ...(period !== undefined ? { period } : {}) });
    } else {
      const text = word();
      // "Categry:VPN" or "Categry: VPN": a name and a colon that is no column of the log.
      const named = /^([\p{L}][\p{L}\p{N} _-]*):(.*)$/u.exec(text);
      if (named && !/^\d/.test(named[2]) && columns.length) unknown.push(named[1]);
      if (text.trim()) terms.push({ kind: "text", text: text.toLowerCase(), not });
    }
    skipSpace();
  }
  return { terms, unknown };
}

export interface CaseQueryContext {
  activities: readonly string[];
  startSource?: StartSource | null;
  /** Working hours on: a case's Duration counts working time. */
  measure?: (start: number, end: number) => number;
  /** The log's clock: Started / Ended compare the case's times as the log writes them. */
  clock?: LogClock;
  /** Round LM-C373: the notes on the cases and who looks into them. */
  beside?: BesideCases;
  /** Round LM-C375: the cases that go on and those that are late, by their ids, and what late means here; absent until it is known. */
  states?: CaseStates;
}
export interface CaseStates { open: ReadonlySet<string>; late: ReadonlySet<string> | null; /** "past their Target date". */ lateWords?: string }

/** "Settled: no" and "Settled: open" ask for those that are not. */
const asksSettled = ({ value, op }: { value: string; op: QueryOp }): boolean => /^(?:no|n|false|0|open|not.*|nein|non)$/i.test(value.trim()) === (op === "!=");

function compare(value: number, op: QueryOp, bound: number): boolean {
  switch (op) {
    case ">": return value > bound;
    case ">=": return value >= bound;
    case "<": return value < bound;
    case "<=": return value <= bound;
    case "!=": return value !== bound;
    default: return value === bound;
  }
}

type ColumnTerm = Extract<QueryTerm, { kind: "column" }>;

/** Whether a value meets a column term. */
function valueMeets(raw: string, term: ColumnTerm): boolean {
  if (term.op !== ":" && term.op !== "=" && term.op !== "!=") {
    const number = queryNumber(raw);
    return number !== null && term.number !== null && compare(number, term.op, term.number);
  }
  const needle = term.value.toLowerCase(), lower = raw.toLowerCase();
  return term.op === "!=" || term.whole || term.number !== null ? lower === needle : lower.includes(needle);
}

/** Whether any of a case's values meets a column term. */
function anyMeets(trace: Trace, term: ColumnTerm, activities: readonly string[]): boolean {
  const { column } = term, meets = (value: string | null | undefined) => !!value && valueMeets(value, term);
  if (column.kind === "case-id") return meets(trace.case_id);
  if (column.kind === "attribute" && meets(trace.attributes?.[column.key])) return true;
  if (trace instanceof LeanTrace) {
    const { starts } = trace.log.reader, tested = testOf(term, trace.log, activities);
    if (tested) for (let at = starts[trace.index]; at < starts[trace.index + 1]; at++) if (tested(at)) return true;
    return false;
  }
  switch (column.kind) {
    case "activity": return trace.events.some((event) => meets(activities[event.activity]));
    case "resource": return trace.events.some((event) => meets(event.resource));
    case "attribute": return trace.events.some((event) => meets(cellAt(event, column.key)));
    default: return false;
  }
}
const tests = new WeakMap<ColumnTerm, { log: LeanCases; activities: readonly string[]; tested: ((event: number) => boolean) | null }>();
/** Round NY: whether an event of a big log meets a term, each value tested once; null where no event has any. */
function testOf(term: ColumnTerm, log: LeanCases, activities: readonly string[]): ((event: number) => boolean) | null {
  let known = tests.get(term);
  if (known?.log !== log || known.activities !== activities) {
    const { column } = term, test = (value: string) => valueMeets(value, term);
    let tested: ((event: number) => boolean) | null = null;
    if (column.kind === "activity") { const met = activities.map((name) => !!name && test(name)), { steps } = log.reader; tested = (event) => met[steps[event]] === true; }
    else if (column.kind === "resource" || column.kind === "attribute") { const marks = log.marks(column.kind === "attribute" ? column.key : null); tested = marks && testedOnce(marks, test); }
    tests.set(term, known = { log, activities, tested });
  }
  return known.tested;
}

/** Round LM-C57: the log's last time on its own clock (wall-clock ms), the year of a month typed without one; undefined for none. */
export function latestWall(traces: readonly Trace[], clock?: LogClock, startSource?: StartSource | null): number | undefined {
  let latest = -Infinity, latestTrace: Trace | null = null;
  for (const trace of traces) {
    const span = caseSpan(trace, startSource);
    if (span && span.last > latest) { latest = span.last; latestTrace = trace; }
  }
  if (!latestTrace) return undefined;
  const sample = firstStamp(latestTrace);
  return (clock && sample ? wallClockMs(timeLike(latest, sample, clock)) : latest) ?? undefined;
}

/** Whether a case meets one term. `text` is its search text (see caseSearchIndex). */
export function caseMeets(trace: Trace, text: string, term: QueryTerm, context: CaseQueryContext): boolean {
  const beside = context.beside;
  // Round LM-C373: and a word of the note on it.
  if (term.kind === "text") return (text.includes(term.text) || (beside?.notes.get(trace.case_id)?.toLowerCase().includes(term.text) ?? false)) !== term.not;
  if (term.kind !== "column") return wordsMeet(trace, text, term, context) !== term.not;
  let met: boolean;
  if (term.column.kind === "started" || term.column.kind === "ended") {
    const span = caseSpan(trace, context.startSource), period = term.period;
    const sample = firstStamp(trace);
    const instant = span ? term.column.kind === "started" ? span.first : span.last : null;
    const wall = instant === null || !period ? null : context.clock && sample ? wallClockMs(timeLike(instant, sample, context.clock)) : instant;
    if (wall === null || !period) met = false;
    else switch (term.op) {
      case ">": met = wall >= period[1]; break;
      case ">=": met = wall >= period[0]; break;
      case "<": met = wall < period[0]; break;
      case "<=": met = wall < period[1]; break;
      case "!=": met = wall < period[0] || wall >= period[1]; break;
      default: met = wall >= period[0] && wall < period[1];
    }
  } else if (term.column.kind === "between") {
    // Round LM-C55: from the first time the case reached the first step to the first time it reached the second after it.
    const from = stepNumber(context.activities, term.column.from), to = stepNumber(context.activities, term.column.to);
    const between = term.number === null || from < 0 || to < 0 ? null : stepsBetween(stepsIn(trace), eventTimes(trace), from, to);
    const seconds = between === null ? null : between[1] > between[0] ? (context.measure ? context.measure(between[0], between[1]) : (between[1] - between[0]) / 1000) : 0;
    met = seconds !== null && compare(seconds, term.op === ":" || term.op === "=" ? ">=" : term.op, term.number!);
  } else if (term.column.kind === "duration" || term.column.kind === "events") {
    if (term.number === null) met = false;
    else if (term.column.kind === "events") met = compare(eventsIn(trace), term.op === ":" ? "=" : term.op, term.number);
    else {
      const span = caseSpan(trace, context.startSource);
      const seconds = !span ? null : context.measure && span.last > span.first ? context.measure(span.first, span.last) : (span.last - span.first) / 1000;
      // "Duration: 5d" reads as at least 5 days.
      met = seconds !== null && compare(seconds, term.op === ":" || term.op === "=" ? ">=" : term.op, term.number);
    }
  } else if (term.column.kind === "settled") met = (beside?.reviews.get(trace.case_id)?.done ?? false) === asksSettled(term);
  else if (term.column.kind === "note" || term.column.kind === "for") {
    const own = term.column.kind === "note" ? beside?.notes.get(trace.case_id) : beside?.reviews.get(trace.case_id)?.who;
    met = (!!own && valueMeets(own, term)) !== (term.op === "!=");
  } else met = anyMeets(trace, term, context.activities) !== (term.op === "!=");
  return met !== term.not;
}

/** Round LM-C375: whether a wall-clock time is where a date typed with a comparison says. */
export const inPeriod = (wall: number, op: QueryOp, [from, to]: readonly [number, number]): boolean => op === ">" ? wall >= to : op === ">=" ? wall >= from : op === "<" ? wall < from : op === "<=" ? wall < to : (wall >= from && wall < to) !== (op === "!=");

const among = new WeakMap<readonly string[], ReadonlySet<string>>();
/** Round LM-C375: whether a case meets a term only a search in words has, before its "not". */
function wordsMeet(trace: Trace, text: string, term: Exclude<QueryTerm, { kind: "column" | "text" }>, context: CaseQueryContext): boolean {
  if (term.kind === "any" || term.kind === "all") return term.kind === "any" ? term.terms.some((own) => caseMeets(trace, text, own, context)) : term.terms.every((own) => caseMeets(trace, text, own, context));
  if (term.kind === "state") return context.states?.[term.state]?.has(trace.case_id) ?? false;
  if (term.kind === "blank") return !anyMeets(trace, { kind: "column", column: { kind: "attribute", key: term.key }, name: term.key, op: ":", value: "", not: false, whole: false, number: null }, context.activities);
  if (term.kind === "among") {
    let held = among.get(term.values);
    if (!held) among.set(term.values, held = new Set(term.values));
    const own = trace.attributes?.[term.key];
    if (own && held.has(own)) return true;
    for (let at = 0, size = eventsIn(trace); at < size; at++) { const value = cellIn(trace, at, term.key); if (value && held.has(value)) return true; }
    return false;
  }
  const steps = stepsIn(trace);
  if (term.kind === "people") {
    const who = new Set<string>(), log = trace instanceof LeanTrace ? trace.log : null, marks = log?.marks(null), from = log ? log.reader.starts[(trace as LeanTrace).index] : 0;
    for (let at = 0; at < steps.length; at++) { const name = log ? marks?.at(from + at) : trace.events[at].resource; if (name) who.add(name); }
    return compare(who.size, term.op === ":" ? "=" : term.op, term.number);
  }
  const step = stepNumber(context.activities, term.step);
  if (term.kind === "times") { let times = 0; for (let at = 0; at < steps.length; at++) if (steps[at] === step) times++; return compare(times, term.op === ":" ? "=" : term.op, term.number); }
  if (term.kind === "first" || term.kind === "last") return steps.length > 0 && steps[term.kind === "first" ? 0 : steps.length - 1] === step;
  if (term.kind === "follows") {
    const other = stepNumber(context.activities, term.other);
    for (let at = 0, come = false; at < steps.length; at++) { if (steps[at] === other && (term.directly ? at > 0 && steps[at - 1] === step : come)) return true; come ||= steps[at] === step; }
    return false;
  }
  if (term.by !== undefined) {
    const log = trace instanceof LeanTrace ? trace.log : null, marks = log?.marks(null), from = log ? log.reader.starts[(trace as LeanTrace).index] : 0;
    for (let at = 0; at < steps.length; at++) if (steps[at] === step && (log ? marks?.at(from + at) : trace.events[at].resource)?.toLowerCase() === term.by) return true;
    return false;
  }
  const times = eventTimes(trace), sample = firstStamp(trace);
  for (let at = 0; at < steps.length; at++) if (steps[at] === step && !Number.isNaN(times[at])) {
    const wall = context.clock && sample ? wallClockMs(timeLike(times[at], sample, context.clock)) : times[at];
    if (wall !== null && inPeriod(wall, term.op ?? ":", term.period!)) return true;
  }
  return false;
}

const stepNumbers = new WeakMap<readonly string[], Map<string, number>>();
/** The index of a step named in any case (-1 when the log has none). */
function stepNumber(activities: readonly string[], lower: string): number {
  let map = stepNumbers.get(activities);
  if (!map) {
    map = new Map();
    activities.forEach((name, index) => { if (!map!.has(name.toLowerCase())) map!.set(name.toLowerCase(), index); });
    stepNumbers.set(activities, map);
  }
  return map.get(lower) ?? -1;
}

const OP_WORDS: Record<QueryOp, string> = { ":": "is", "=": "is", "!=": "is not", ">": "over", ">=": "at least", "<": "under", "<=": "at most" };
const DATE_WORDS: Record<QueryOp, string> = { ":": "in", "=": "in", "!=": "not in", ">": "after", ">=": "from", "<": "before", "<=": "up to" };

/** What the search understood, in words: "Category is “VPN”, with “high”, without “closed”". Empty for one plain word. */
export function queryReading(parsed: ParsedCaseQuery): string {
  const { terms } = parsed;
  if (!terms.length || (terms.length === 1 && terms[0].kind === "text" && !terms[0].not)) return "";
  return terms.map((term): string => {
    if (term.kind !== "column" && term.kind !== "text") return "";
    if (term.kind === "text") return `${term.not ? "without" : "with"} “${term.text}”`;
    const kind = term.column.kind;
    if (kind === "started" || kind === "ended") {
      const day = !!term.period && term.period[1] - term.period[0] <= 86_400_000;
      // Round LM-C57: a month or quarter typed without its year says the one read ("February" -> "February 2025").
      const year = term.period && !/\d{4}/.test(term.value) ? ` ${new Date(term.period[0]).getUTCFullYear()}` : "";
      const phrase = term.period ? `${kind} ${day && (term.op === ":" || term.op === "=") ? "on" : DATE_WORDS[term.op]} ${term.value}${year}` : `${kind} “${term.value}” (no date: write 2025-02-18, February 2025, Q1 2025 or 2025)`;
      return term.not ? `not (${phrase})` : phrase;
    }
    let op = OP_WORDS[term.op];
    if ((term.op === ":" || term.op === "=") && kind !== "events" && kind !== "duration" && !term.whole && term.number === null) op = "has";
    let phrase: string;
    if (kind === "duration") phrase = `taking ${term.op === ":" || term.op === "=" ? "at least" : op} ${term.value}`;
    else if (kind === "between") phrase = `${term.name} taking ${term.op === ":" || term.op === "=" ? "at least" : op} ${term.value}`;
    else if (kind === "settled") phrase = asksSettled(term) ? "settled" : "not settled yet";
    else if (kind === "note") phrase = `with “${term.value}” in the note`;
    else if (kind === "for") phrase = `${term.op === "!=" ? "not " : ""}given to “${term.value}”`;
    else if (kind === "events") phrase = `${term.op === ":" || term.op === "=" ? "" : `${op} `}${term.value} events`;
    else phrase = `${term.name} ${op} “${term.value}”`;
    return term.not ? `not (${phrase})` : phrase;
  }).join(", ");
}

/** The indexed cases that meet every term; with a word, the cases whose id has it first (as before). */
export function findCases<T extends Trace>(index: ReadonlyArray<{ key: number; trace: T; text: string }>, parsed: ParsedCaseQuery,
  context: CaseQueryContext): Array<{ key: number; trace: T; text: string }> {
  type Row = { key: number; trace: T; text: string };
  const { terms } = parsed;
  if (!terms.length) return index as Row[];
  const word = terms.find((term): term is Extract<QueryTerm, { kind: "text" }> => term.kind === "text" && !term.not)?.text;
  const byId: Row[] = [], other: Row[] = [];
  for (const row of index) {
    let meets = true;
    for (const term of terms) if (!caseMeets(row.trace, row.text, term, context)) { meets = false; break; }
    if (!meets) continue;
    if (word !== undefined && row.trace.case_id.toLowerCase().includes(word)) byId.push(row);
    else other.push(row);
  }
  return byId.length ? byId.concat(other) : other;
}

// Round LM-C55: Keep / Leave out after a search set a filter of the cases'
// ids ("only cases found by “Category: VPN” (726)"). It worked on that log,
// but a saved filter set or the filters carried to next month's export kept
// those ids, which the next log does not have, and the Filters panel could
// not show or change it. A search of column terms the filters can say
// themselves now becomes those filters: "Category: VPN" the attribute filter
// (only cases with Category “VPN”), "Step: Reopened" the cases through the
// step, "Resource: Dan Evans" the cases Dan worked on, "Duration > 10d" the
// case duration filter, "Events >= 12" the case length; a second column
// ("Category: VPN Priority: P1", or "Step: Reopened" left out once VPN is
// kept) one more condition beside the first. Words, a part of a value,
// numbers compared, dates, the time between two steps, or a duration or
// length the filters already bound still go by id.

export interface SearchFilterContext {
  traces: readonly Trace[];
  activities: readonly string[];
  /** Working hours on: the search's Duration counts working time, which the duration filter is not given here. */
  working: boolean;
  /** Round LM-C56: the log's clock, on which Started / Ended become the time frame's bounds. */
  clock?: LogClock;
  /** Round LM-C56: the log has a step-start column (Started reads it; the time frame does not): Started goes by id. */
  startColumn?: boolean;
}

/** A wall-clock instant (ms) as a bound the filters send: "2025-02-01T00:00" on the log's clock, with its offset there. */
function wallBound(ms: number, clock: LogClock | undefined): string {
  const iso = new Date(ms).toISOString().slice(0, 19);
  const text = iso.endsWith(":00") ? iso.slice(0, 16) : iso;
  return clock ? wallInputWithOffset(clock, text) : text;
}

/** The log's own spellings of a value typed in any case ("vpn" -> "VPN", and "Vpn" where the log has both). */
function spellings(column: QueryColumn, lower: string, context: SearchFilterContext): string[] {
  const found = new Set<string>();
  const add = (value: string | null | undefined) => { if (value && value.toLowerCase() === lower) found.add(value); };
  if (column.kind === "activity") for (const name of context.activities) add(name);
  else tellValues(context.traces, column, add);
  return [...found];
}

/** Round LM-C57: at most this many values stand for a part of a value in the filters (more go by id). */
export const PART_VALUES = 50;

/** Round LM-C57: every value of the column holding `lower` (in any case), as the log spells them, sorted. */
function containing(column: QueryColumn, lower: string, context: SearchFilterContext): string[] {
  const found = new Set<string>();
  const add = (value: string | null | undefined) => { if (value && !found.has(value) && value.toLowerCase().includes(lower)) found.add(value); };
  if (column.kind === "activity") for (const name of context.activities) add(name);
  else tellValues(context.traces, column, add);
  return [...found].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
}

/** Where a column's values are written: on the cases (XES trace attributes), on the events, or both. */
function columnLevel(key: string, traces: readonly Trace[]): "case" | "event" | "both" | null {
  const log = leanLog(traces);
  let onCase = false, onEvent = log?.columnEvents().has(key) ?? false;
  for (const trace of traces) {
    if (!onCase && trace.attributes && trace.attributes[key] !== undefined) onCase = true;
    if (!onEvent && !log) for (const event of trace.events) if (event.attributes && event.attributes[key] !== undefined) { onEvent = true; break; }
    if (onCase && onEvent) return "both";
  }
  return onCase ? "case" : onEvent ? "event" : null;
}

/** Whether the server reads the values of a column as the numbers they are here ("1.234,50" is one here only). */
function sameNumbers(column: QueryColumn, context: SearchFilterContext): boolean {
  let same = true, any = false;
  tellValues(context.traces, column, (value) => {
    if (!same || !value?.trim()) return;
    const here = queryNumber(value), there = Number(value);
    if (here === null ? Number.isFinite(there) : here !== there) same = false;
    any ||= here !== null;
  });
  return same && any;
}

/**
 * Round LM-C233: a term as a condition of its own ("Amount > 1000", a word in a column of texts, several terms left out
 * at once), for what the other filters cannot say; null for one that no condition says. `negate`: the cases it finds go.
 */
function termCondition(term: QueryTerm, negate: boolean, context: SearchFilterContext): CaseCondition | null {
  if (term.kind !== "column") {
    // Round LM-C375: what only a search in words asks for.
    const not = negate !== term.not, side = not ? { not: true } : {};
    if (term.kind === "text" || term.kind === "any" || term.kind === "all" || term.kind === "state") return null;
    if (term.kind === "blank") { const level = columnLevel(term.key, context.traces); return level === null || level === "both" ? null : { kind: "blank", ...side, key: level === "case" ? `case:${term.key}` : term.key }; }
    if (term.kind === "among") { const level = columnLevel(term.key, context.traces); return level === null || level === "both" || !term.values.length || term.values.length > PART_VALUES ? null : { kind: "value", ...side, key: level === "case" ? `case:${term.key}` : term.key, values: [...term.values] }; }
    const bounds = (op: QueryOp, number: number) => op === ">" ? { min: number + 1 } : op === ">=" ? { min: number } : op === "<" ? { max: number - 1 } : op === "<=" ? { max: number } : op === "!=" ? null : { min: number, max: number };
    if (term.kind === "people") { const own = bounds(term.op, term.number); return own && { kind: "distinct", ...side, key: "org:resource", ...own }; }
    const spelled = (lower: string) => context.activities[stepNumber(context.activities, lower)], step = spelled(term.step);
    if (step === undefined) return null;
    if (term.kind === "times") { const own = bounds(term.op, term.number); return own && { kind: "step", ...side, step, ...own }; }
    if (term.kind === "first" || term.kind === "last") return { kind: term.kind, ...side, values: [step] };
    if (term.kind === "follows") return spelled(term.other) === undefined ? null : { kind: "follows", ...side, step, other: spelled(term.other), ...(term.directly ? { directly: true } : {}) };
    return term.by === undefined ? null : { kind: "value", ...side, key: "org:resource", step, values: spellings({ kind: "resource" }, term.by, context) };
  }
  const { column, op } = term, not = negate !== (op === "!="), side = not ? { not: true } : {};
  if (column.kind === "duration") {
    if (context.working || term.number === null || term.number < 0 || op === "!=") return null;
    return { kind: "duration", ...side, ...(op === "<" || op === "<=" ? { max: term.number } : { min: term.number }) };
  }
  if (column.kind === "between") {
    const from = stepNumber(context.activities, column.from), to = stepNumber(context.activities, column.to);
    if (context.working || from < 0 || to < 0 || term.number === null || term.number < 0 || op === "!=" || (op === "<" && term.number === 0)) return null;
    const bound = op === "<" ? { max: term.number - 0.001 } : op === "<=" ? { max: term.number } : { min: op === ">" ? term.number + 0.001 : term.number };
    return { kind: "span", ...side, step: context.activities[from], other: context.activities[to], ...bound };
  }
  if (column.kind !== "attribute" && column.kind !== "activity" && column.kind !== "resource") return null;
  let key = "org:resource";
  if (column.kind === "attribute") {
    const level = columnLevel(column.key, context.traces);
    if (level === null || level === "both") return null;
    key = level === "case" ? `case:${column.key}` : column.key;
  }
  if (op === ":" || op === "=" || op === "!=") {
    if (!term.whole && (op === "!=" || term.number !== null)) return null;
    const lower = term.value.toLowerCase(), values = term.whole ? spellings(column, lower, context) : containing(column, lower, context);
    if (!values.length) return null;
    if (column.kind === "activity") return values.length === 1 ? { kind: "step", ...side, step: values[0] } : null;
    return values.length <= PART_VALUES ? { kind: "value", ...side, key, values } : { kind: "text", ...side, key, values: [term.value] };
  }
  if (column.kind !== "attribute" || term.number === null || !sameNumbers(column, context)) return null;
  const bound = op === ">" ? { min: term.number + JUST_BESIDE } : op === ">=" ? { min: term.number } : op === "<" ? { max: term.number - JUST_BESIDE } : { max: term.number };
  return { kind: "number", ...side, key, ...bound };
}

const NO_CONDITION: CaseCondition = { kind: "value" };

/** Round LM-C375: a term in the words of the filters ("“No access” is done at least 2 times"); null for one no filter says. */
export function termWords(term: QueryTerm, context: SearchFilterContext): string | null {
  const line = term.kind === "any" ? term.terms.map((own) => termCondition(own, own.not, context)) : [termCondition(term, term.kind === "column" && term.not, context)];
  if (line.includes(null)) return null;
  const own = sameColumn(line as CaseCondition[]);
  // "Neither City nor North": not one of these values.
  if (term.kind === "any" && term.not) return own.length === 1 ? caseConditionWords({ ...own[0], not: true }) : null;
  return own.map(caseConditionWords).join(" or ");
}
/** "Estate is “Quayside” or “Northgate”": values of one column, one of which is enough, are one condition. */
function sameColumn(line: readonly CaseCondition[]): CaseCondition[] {
  const out: CaseCondition[] = [];
  for (const own of line) {
    const first = own.kind === "value" || own.kind === "first" || own.kind === "last" ? out.find(({ kind, key, step, not }) => kind === own.kind && key === own.key && step === own.step && !not && !own.not) : undefined;
    if (first) first.values = [...new Set([...first.values ?? [], ...own.values ?? []])]; else out.push({ ...own });
  }
  return out;
}

const FLIPPED: Partial<Record<QueryOp, QueryOp>> = { ">": "<=", ">=": "<", "<": ">=", "<=": ">", ":": "<", "=": "<" };

/**
 * The filters (on top of `applied`) that keep (or leave out) the cases a search finds, when every term of it is one
 * the filters say themselves; null when the cases must go by id.
 */
export function searchFilters(applied: FilterOptions | null | undefined, parsed: ParsedCaseQuery, keep: boolean, context: SearchFilterContext): FilterOptions | null {
  const { terms } = parsed;
  if (!terms.length || parsed.unknown.length) return null;
  const out: FilterOptions = { ...(applied ?? {}) };
  const alsoKept = (line: (CaseCondition | null)[]): boolean => {
    if (line.includes(null)) return false;
    out.caseConditions = [...out.caseConditions ?? [], line as CaseCondition[]];
    return true;
  };
  // Round LM-C233: without the cases that meet all of several terms stay those that fail one of them.
  if (!keep && terms.length !== 1) return alsoKept(terms.flatMap((term) => {
    if (term.kind !== "any") return [termCondition(term, term.kind === "column" ? !term.not : true, context)];
    // "Quayside or Northgate": left out are those with neither, which one condition says where it is one column.
    const own = sameColumn(term.terms.map((other) => termCondition(other, other.not, context) ?? NO_CONDITION));
    return own.includes(NO_CONDITION) ? [null] : term.not ? own : own.length === 1 ? [{ ...own[0], not: !own[0].not }] : [null];
  })) ? out : null;
  let attributeFree = !out.attributeKey && !out.keepAttributeValues?.length && !out.removeAttributeValues?.length;
  let caseFree = !out.caseAttributeKey && !out.keepCaseAttributeValues?.length && !out.removeCaseAttributeValues?.length;
  const durationFree = out.caseDurationMin === undefined && out.caseDurationMax === undefined && !out.caseDurationWorkingSlots;
  const lengthFree = !out.minLength && !out.maxLength;
  let durationMin: number | undefined, durationMax: number | undefined, lengthMin: number | undefined, lengthMax: number | undefined;
  // Round LM-C56: "Started: 2025-02" the time frame's cases started in it (wall-clock ms, [low, high)).
  const timeFree = !out.timeFrom && !out.timeTo;
  let timeMode: "traces_starting" | "traces_completing" | undefined, timeLow = -Infinity, timeHigh = Infinity;
  // Round LM-C56: "Triage → Resolved > 2d" the time from one step to another (left out: those cases left out).
  let span: { from: string; to: string; min?: number; max?: number; remove: boolean } | undefined;
  for (const term of terms) {
    if (term.kind !== "column") {
      // Round LM-C375: "in Quayside or Northgate" is a line of the filters, "neither" a line for each.
      const negate = term.kind !== "text" && term.not !== !keep, own = term.kind === "any" ? sameColumn(term.terms.map((other) => termCondition(other, other.not, context) ?? NO_CONDITION)) : null;
      if (own ? own.includes(NO_CONDITION) || !(negate ? own.every((other) => alsoKept([{ ...other, not: !other.not }])) : alsoKept(own)) : !alsoKept([termCondition(term, !keep, context)])) return null;
      continue;
    }
    const kind = term.column.kind;
    // The cases the term finds are left out, or the term itself says "not".
    const negate = term.not !== !keep;
    if (kind === "attribute" || kind === "activity" || kind === "resource") {
      if (term.op !== ":" && term.op !== "=" && term.op !== "!=") {
        if (!alsoKept([termCondition(term, negate, context)])) return null;
        continue;
      }
      // Round LM-C57: a part of a value ("Category: wi", "Priority: p") is the values holding it, each named in the
      // filter ("Wi-Fi"; "P1", "P2", "P3", "P4"), as long as they are few enough to read.
      if (!term.whole && (term.op === "!=" || term.number !== null)) return null;
      const values = term.whole ? spellings(term.column, term.value.toLowerCase(), context) : containing(term.column, term.value.toLowerCase(), context);
      if (!values.length) return null;
      if (values.length > PART_VALUES) {
        if (!alsoKept([termCondition(term, negate, context)])) return null;
        continue;
      }
      // Keep the cases with the value, or leave them out.
      const withValue = (term.op !== "!=") !== negate;
      let level: "case" | "event";
      if (term.column.kind === "attribute") {
        const where = columnLevel(term.column.key, context.traces);
        if (where === null || where === "both") return null;
        level = where;
      } else level = "event";
      const key = term.column.kind === "attribute" ? term.column.key : kind === "activity" ? "concept:name" : "org:resource";
      if (level === "case" && caseFree) {
        caseFree = false;
        out.caseAttributeKey = key;
        if (withValue) out.keepCaseAttributeValues = values; else out.removeCaseAttributeValues = values;
      } else if (level === "event" && attributeFree) {
        attributeFree = false;
        out.attributeKey = key;
        out.attributeMode = "traces";
        if (withValue) out.keepAttributeValues = values; else out.removeAttributeValues = values;
      } else {
        // The filter for this kind of value holds a column already: one more condition beside it (a case attribute under its "case:" name).
        out.attributeConditions = [...out.attributeConditions ?? [], { key: level === "case" ? `case:${key}` : key, ...(withValue ? { keep: values } : { remove: values }) }];
      }
      continue;
    }
    if (kind === "duration") {
      if (context.working || !durationFree || term.number === null || term.number < 0) return null;
      const op = negate ? FLIPPED[term.op] : term.op;
      const seconds = term.number;
      if (op === ":" || op === "=" || op === ">=" || op === ">") {
        if (durationMin !== undefined) return null;
        // ">" and ">=" read the same (a case of exactly 10 days is no real case for "> 10d"): the bound reads as typed.
        durationMin = seconds;
      } else if (op === "<" || op === "<=") {
        if (durationMax !== undefined) return null;
        durationMax = seconds;
      } else return null;
      continue;
    }
    if (kind === "between" && term.column.kind === "between") {
      const from = stepNumber(context.activities, term.column.from), to = stepNumber(context.activities, term.column.to);
      const names = { from: context.activities[from], to: context.activities[to] };
      const applied = out.stepSpan;
      // A span already applied: only one of the same two steps, kept on the calendar, is narrowed further.
      if (applied && (applied.from !== names.from || applied.to !== names.to || applied.remove || applied.workingSlots)) return null;
      if (context.working || from < 0 || to < 0 || term.number === null || term.number < 0 || term.op === "!=") return null;
      if (span && (span.from !== names.from || span.to !== names.to || span.remove !== negate)) return null;
      span ??= { ...names, remove: negate };
      // "Triage → Resolved: 2d" reads as at least 2 days, as the search reads it; "> 2d" leaves out a case of exactly
      // 2 days (a millisecond over: times are read to the millisecond), as the search does.
      if (term.op === "<" || term.op === "<=") {
        if (span.max !== undefined || (term.op === "<" && term.number === 0)) return null;
        span.max = term.op === "<" ? term.number - 0.001 : term.number;
      } else {
        if (span.min !== undefined) return null;
        span.min = term.op === ">" ? term.number + 0.001 : term.number;
      }
      continue;
    }
    if (kind === "started" || kind === "ended") {
      const period = term.period;
      const mode = kind === "started" ? "traces_starting" : "traces_completing";
      // A time frame already applied: only one of the same kind is narrowed further ("started in February", then the
      // first half of it left out).
      if ((!timeFree && out.timeMode !== mode) || !period || (timeMode && timeMode !== mode) || (kind === "started" && context.startColumn)) return null;
      if (!timeMode && !timeFree) {
        const wall = (value: string | undefined) => value ? Date.parse(`${wallInputText(value).replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d)$/, "$1:00")}Z`) : NaN;
        const low = wall(out.timeFrom), high = wall(out.timeTo);
        if (out.timeFrom && Number.isNaN(low)) return null;
        if (out.timeTo && Number.isNaN(high)) return null;
        if (out.timeFrom) timeLow = low;
        // The applied upper bound is the last second in it.
        if (out.timeTo) timeHigh = high + 1000;
      }
      timeMode = mode;
      // Left out: the other side of the bound ("Started < 2025-02" left out is "Started >= 2025-02"); a period left out is no one time frame.
      const op = negate ? term.op === "!=" ? ":" : term.op === ":" || term.op === "=" ? null : FLIPPED[term.op]! : term.op;
      if (op === null || op === "!=") return null;
      if (op === ":" || op === "=") { timeLow = Math.max(timeLow, period[0]); timeHigh = Math.min(timeHigh, period[1]); }
      else if (op === ">=") timeLow = Math.max(timeLow, period[0]);
      else if (op === ">") timeLow = Math.max(timeLow, period[1]);
      else if (op === "<") timeHigh = Math.min(timeHigh, period[0]);
      else timeHigh = Math.min(timeHigh, period[1]);
      continue;
    }
    if (kind === "events") {
      const n = term.number;
      if (!lengthFree || n === null || !Number.isInteger(n) || n < 0) return null;
      const op = term.op === ":" ? "=" : term.op;
      if (op === "=" || op === "!=") {
        if (negate || op === "!=" || lengthMin !== undefined || lengthMax !== undefined || n < 1) return null;
        lengthMin = n; lengthMax = n;
        continue;
      }
      const flipped = negate ? FLIPPED[op]! : op;
      if (flipped === ">" || flipped === ">=") {
        if (lengthMin !== undefined) return null;
        lengthMin = flipped === ">" ? n + 1 : n;
      } else {
        if (lengthMax !== undefined) return null;
        lengthMax = flipped === "<" ? n - 1 : n;
        // A most of 0 events means no bound to the filter.
        if (lengthMax < 1) return null;
      }
      continue;
    }
    return null;
  }
  if (durationMin !== undefined && durationMax !== undefined && durationMin > durationMax) return null;
  if (lengthMin !== undefined && lengthMax !== undefined && lengthMin > lengthMax) return null;
  if (span) {
    let { min, max, remove } = span;
    const applied = out.stepSpan;
    if (applied) {
      // "> 2d" kept, then "> 10d" left out: the cases from 2 to 10 days (one side of a bound left out keeps the other).
      if (remove) {
        if ((min === undefined) === (max === undefined)) return null;
        if (min !== undefined) { max = min - 0.001; min = undefined; } else { min = max! + 0.001; max = undefined; }
        remove = false;
      }
      if (applied.min !== undefined) min = min === undefined ? applied.min : Math.max(min, applied.min);
      if (applied.max !== undefined) max = max === undefined ? applied.max : Math.min(max, applied.max);
    }
    if ((min !== undefined && max !== undefined && min > max) || (max !== undefined && max < 0)) return null;
    out.stepSpan = { from: span.from, to: span.to, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(remove ? { remove: true } : {}) };
  }
  if (timeMode) {
    if (timeLow >= timeHigh) return null;
    // Bounds inclusive: the last second before the next period ("2025-02-28T23:59:59"), as Work over time sends a month.
    delete out.timeFrom; delete out.timeTo;
    if (timeLow > -Infinity) out.timeFrom = wallBound(timeLow, context.clock);
    if (timeHigh < Infinity) out.timeTo = wallBound(timeHigh - 1000, context.clock);
    out.timeMode = timeMode;
  }
  if (durationMin !== undefined) out.caseDurationMin = durationMin;
  if (durationMax !== undefined) out.caseDurationMax = durationMax;
  if (lengthMin !== undefined && lengthMin > 0) out.minLength = lengthMin;
  if (lengthMax !== undefined) out.maxLength = lengthMax;
  return out;
}
