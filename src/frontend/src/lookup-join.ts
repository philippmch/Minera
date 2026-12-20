// Round LM-C29: an event table opened together with the tables that describe
// its cases (or its customers, products, staff). Systems export events in one
// table and the rest beside it: an ERP's order lines and orders, a ticket
// tool's events and tickets, a database dump's events.csv with cases.csv and
// customers.csv, an Excel report's "Events" sheet beside its "Cases" sheet, a
// JSON answer's "events" list beside its "cases" list. Opened together they
// were refused ("cases.csv has no “activity” ... Files open together when they
// share one header"), so a case's customer, segment or amount never reached the
// log. Now a table whose rows each carry one id that the event table holds in a
// column (its case id, or a customer id a case table brought in) adds its other
// columns to every event with that id.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles } from "./csv-column-guess";
import { completeRecordsEnd } from "./csv-date-time";
import { withoutPreamble } from "./csv-preamble";

/**
 * Files gathered from a folder or archive (not picked one by one): the
 * largest table, or the parts of one, opens with the columns of every other
 * table that describes its events; when none does, `fallback` says what opens
 * instead (or throws the question which log to open).
 */
export interface LookupOpen {
  fallback: () => Promise<File[]> | File[];
  /** Marks the opened log with what it left out (an archive's other logs); otherwise the note names them. */
  annotate?: (result: File, unused: readonly File[]) => void;
}
const lookupModes = new WeakMap<File, LookupOpen>();
/** The files to open as an event table with the tables that describe it, falling back as `mode` says. */
export function lookupOpen<T extends readonly File[]>(files: T, mode: LookupOpen): T {
  for (const file of files) lookupModes.set(file, mode);
  return files;
}
/** The mode the files were gathered with (taken: a fallback's files open as picked). */
export function lookupModeOf(files: readonly File[]): LookupOpen | undefined {
  const mode = files.length ? lookupModes.get(files[0]) : undefined;
  for (const file of files) lookupModes.delete(file);
  return mode;
}

/** A table read whole: its column names and rows of cell texts. */
export interface ParsedTable { name: string; names: string[]; rows: string[][]; }

/** A table that describes the events larger than this is not read into memory to be added. */
export const LOOKUP_LIMIT = 64 << 20;
/** Events whose values are compared with a table's ids before it is added. */
const SAMPLE_ROWS = 5000;

/** The same id however a tool wrote it: edge spaces, and "17.0" (a pandas or Excel number) for 17. */
export const idText = (value: string | undefined): string => {
  const text = (value ?? "").trim();
  return /^-?\d+\.0+$/.test(text) ? text.replace(/\.0+$/, "") : text;
};

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const singular = (word: string) => word.replace(/ies$/, "y").replace(/(ss|x|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1");
/** "customers.csv", "Customers" (a sheet), "data.customers" (a JSON path): "customer". */
export const tableStem = (name: string): string => singular(plain(name.replace(/\.(csv|tsv|txt|xlsx|xlsm|parquet|json|jsonl|ndjson)(\.gz)?$/i, "").replace(/^.*[/.]/, "")));
const ID_WORD = /^(id|key|nr|no|num|number|code|ref|nummer)$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const CASE_TABLE = /case|fall|vorgang|order|auftrag|ticket|instance|trace|claim|application|antrag|request|incident|dossier|zaak|caso/;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}[ T]\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}\s+\d/;

/**
 * Whether an event column's name says it holds the ids of a table's key
 * column: the same name ("customer_id" and "customer_id"), or the table's name
 * before the key ("customer_id" or "CustomerID" for "id" in customers.csv), or
 * a key named after its table ("customer" for "customer_id").
 */
export function namesTheKey(column: string, key: string, table: string): boolean {
  const c = plain(column), k = plain(key), stem = tableStem(table);
  if (!c || !k) return false;
  if (c === k) return true;
  if (ID_WORD.test(k) && stem && (c === stem + k || c === stem || c === `${stem}s${k}`)) return true;
  // "customer" (events) for "customer_id" / "customer_nr" (the customers' key), and the other way round.
  const word = k.replace(/(id|key|nr|no|number|code|ref)$/, "");
  if (word && word !== k && (c === word || c === singular(word))) return true;
  const cWord = c.replace(/(id|key|nr|no|number|code|ref)$/, "");
  return !!cWord && cWord !== c && (k === cWord || k === singular(cWord));
}

/** One table to add: which event column holds its ids, its key column, and the columns it adds (as named in the log). */
export interface LookupStep {
  table: ParsedTable;
  /** The event column (or a column an earlier table added) that holds the ids. */
  column: string;
  /** The table's column with one row per id. */
  key: string;
  /** The table's columns added, by index, and their names in the log. */
  added: Array<{ index: number; name: string }>;
  /** The table's rows by id. */
  byId: Map<string, string[]>;
  /** Share of the sampled events whose value the table holds. */
  share: number;
}

export interface LookupPlan {
  /** The event table's own columns. */
  names: string[];
  steps: LookupStep[];
  /** Tables not added, with why (as a clause: "shares no ids with events.csv"). */
  skipped: Array<{ name: string; reason: string; part?: boolean }>;
}

/** Columns whose every filled value is different (and filled in nearly every row): a table's ids. */
function keyColumns(table: ParsedTable): number[] {
  const keys: number[] = [];
  for (let index = 0; index < table.names.length; index += 1) {
    if (!table.names[index].trim()) continue;
    const seen = new Set<string>();
    let filled = 0, unique = true, dates = 0;
    for (const row of table.rows) {
      const value = idText(row[index]);
      if (!value) continue;
      filled += 1;
      if (DATE_LIKE.test(value)) dates += 1;
      if (seen.has(value)) { unique = false; break; }
      seen.add(value);
    }
    if (unique && filled > 0 && filled >= table.rows.length * 0.9 && dates < filled / 2) keys.push(index);
  }
  return keys;
}

/**
 * Which tables add columns to the events, and by which columns. `names` and
 * `rows` are the event table's header and its first rows. A table joins by a
 * key column (one row per id) when at least half the sampled events hold one
 * of its ids in a column named for it, in the case column, or (for ids that
 * are not plain numbers) in any column; a table added this way lends its
 * columns to the next (customers through a case table's customer id). A table
 * with mostly the event table's own columns is another part of it, not added.
 */
export function planLookups(names: readonly string[], rows: readonly string[][], tables: readonly ParsedTable[], eventsName: string): LookupPlan {
  const own = names.map((name) => name.trim());
  const roles = guessCsvRoles(own, rows.slice(0, 200)), caseColumn = roles.caseColumn;
  // Columns to look ids up in: the events' own, then those the added tables bring. Not the activity or the time:
  // a report's count per activity ("Summary") describes the log, not its events.
  const columns = own.map((name, index) => ({ name, values: name === roles.activityColumn || name === roles.timestampColumn ? [] : rows.map((row) => idText(row[index])) }));
  const plan: LookupPlan = { names: own, steps: [], skipped: [] };
  const taken = new Set(own);
  const ownNames = new Set(own.map(plain).filter(Boolean));
  let pending = [...tables];
  for (const table of tables) {
    const shared = table.names.filter((name) => ownNames.has(plain(name))).length;
    if (shared * 2 > Math.min(ownNames.size, table.names.filter((name) => name.trim()).length)) {
      plan.skipped.push({ name: table.name, reason: `has mostly the columns of ${eventsName}`, part: true });
      pending = pending.filter((other) => other !== table);
    }
  }
  for (let progress = true; progress && pending.length;) {
    progress = false;
    for (const table of [...pending]) {
      let best: { column: number; key: number; score: [number, number, number] } | null = null;
      const keys = keyColumns(table);
      for (const key of keys) {
        const ids = new Set(table.rows.map((row) => idText(row[key])).filter(Boolean));
        const numeric = [...ids].every((id) => NUMBER.test(id));
        columns.forEach((column, index) => {
          const filled = column.values.filter(Boolean);
          if (!filled.length) return;
          const named = namesTheKey(column.name, table.names[key], table.name);
          // Plain numbers match by chance (an order number against a product number): only under a name that says so,
          // or a case table's (cases.csv, "Case number") numbers against the case column.
          if (!named && numeric && !(column.name === caseColumn && CASE_TABLE.test(`${plain(table.name)} ${plain(table.names[key])}`))) return;
          let hits = 0;
          const distinct = new Set<string>();
          for (const value of filled) if (ids.has(value)) { hits += 1; distinct.add(value); }
          const share = hits / filled.length;
          if (share < 0.5 || (!named && distinct.size < 2)) return;
          const score: [number, number, number] = [named ? 1 : 0, share, distinct.size];
          if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1] || (score[1] === best.score[1] && score[2] > best.score[2]))))
            best = { column: index, key, score };
        });
      }
      if (!best) continue;
      const chosen: { column: number; key: number; score: [number, number, number] } = best;
      const byId = new Map<string, string[]>();
      for (const row of table.rows) { const id = idText(row[chosen.key]); if (id && !byId.has(id)) byId.set(id, row); }
      const source = columns[chosen.column];
      const added: LookupStep["added"] = [];
      table.names.forEach((raw, index) => {
        const name = raw.trim();
        if (index === chosen.key || !name) return;
        // A column the events already carry with the same values ("customer" in both) is not added twice.
        const same = columns.find((column) => plain(column.name) === plain(name));
        if (same && source.values.every((id, row) => !id || !byId.has(id) || idText(byId.get(id)![index]) === same.values[row])) return;
        let shown = taken.has(name) ? `${tableStem(table.name) || "table"}.${name}` : name;
        for (let n = 2; taken.has(shown); n += 1) shown = `${name} (${n})`;
        taken.add(shown);
        added.push({ index, name: shown });
      });
      plan.steps.push({ table, column: source.name, key: table.names[chosen.key].trim(), added, byId, share: chosen.score[1] });
      for (const { index, name } of added) columns.push({ name, values: source.values.map((id) => idText(byId.get(id)?.[index])) });
      pending = pending.filter((other) => other !== table);
      progress = true;
    }
  }
  for (const table of pending)
    plan.skipped.push({ name: table.name, reason: keyColumns(table).length ? `shares no ids with ${eventsName}` : "has no column with one row per id" });
  return plan;
}

/** The values the plan adds to one event (its own cells `fields`), in the order of the added columns. */
export function lookupValues(plan: LookupPlan, fields: readonly string[], matched?: number[]): string[] {
  const values = new Map<string, string>();
  const out: string[] = [];
  plan.steps.forEach((step, at) => {
    const own = plan.names.indexOf(step.column);
    const row = step.byId.get(idText(own >= 0 ? fields[own] : values.get(step.column)));
    if (row && matched) matched[at] += 1;
    for (const { index, name } of step.added) { const value = row?.[index] ?? ""; values.set(name, value); out.push(value); }
  });
  return out;
}

/** The names of the columns the plan adds, in order. */
export const lookupNames = (plan: LookupPlan): string[] => plan.steps.flatMap((step) => step.added.map((column) => column.name));

/** What was added to an opened log, for the Event log's note. */
export interface LookupInfo {
  events: string;
  rows: number;
  added: Array<{ name: string; column: string; key: string; columns: string[]; matched: number; via?: string }>;
  skipped: Array<{ name: string; reason: string }>;
}

export function lookupInfo(plan: LookupPlan, events: string, rows: number, matched: readonly number[]): LookupInfo {
  return {
    events,
    rows,
    added: plan.steps.map((step, at) => ({
      name: step.table.name,
      column: step.column,
      key: step.key,
      columns: step.added.map((column) => column.name),
      matched: matched[at] ?? 0,
      via: plan.names.includes(step.column) ? undefined : plan.steps.find((other) => other.added.some((column) => column.name === step.column))?.table.name,
    })),
    skipped: plan.skipped.map(({ name, reason }) => ({ name, reason })),
  };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;

const ownColumns = new WeakMap<File, number>();
/** Round LM-C29: how many of a joined log's columns are the event table's own (the added ones follow them). */
export const ownColumnCount = (file: File | null | undefined): number | undefined => file ? ownColumns.get(file) : undefined;
/** A table built with added columns after its `count` own ones. */
export function markOwnColumns(file: File, count: number): File { ownColumns.set(file, count); return file; }
/** A file rewritten from a joined one (its times made readable) keeps the count. */
export function keepOwnColumns(from: File, to: File): File { const count = ownColumns.get(from); if (count !== undefined) ownColumns.set(to, count); return to; }

/** A table file without lines above its header (a report's title), as the CSV path would read it. */
export async function headedTable(file: File): Promise<File> {
  const sample = await file.slice(0, 1 << 16).text();
  return withoutPreamble(file, sample, file.size > 1 << 16)?.file ?? file;
}

/** A table read whole (one that adds columns), or why it is not. */
export async function readTable(name: string, file: File): Promise<ParsedTable | string> {
  if (file.size > LOOKUP_LIMIT) return `is larger than ${LOOKUP_LIMIT >> 20} MB`;
  const text = await (await headedTable(file)).text();
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (records.length < 2) return "has no rows";
  const delimiter = delimiterForHeader(file.name, records[0], records.slice(1, 21)) ?? ",";
  return { name, names: csvHeaderNames(records[0], delimiter).map((field) => field.trim()), rows: records.slice(1).map((record) => csvHeaderNames(record, delimiter)) };
}

/** The event table's header, delimiter and first rows, to plan with. */
export async function tableSample(name: string, file: File): Promise<{ names: string[]; rows: string[][]; delimiter: string }> {
  const sample = await file.slice(0, 4 << 20).text();
  const truncated = file.size > 4 << 20;
  const header = csvHeaderLine(sample);
  const delimiter = delimiterForHeader(name, header, csvDataRows(sample, truncated)) ?? ",";
  return { names: csvHeaderNames(header, delimiter).map((field) => field.trim()), rows: csvDataRows(sample, truncated, SAMPLE_ROWS).map((row) => csvHeaderNames(row, delimiter)), delimiter };
}

/**
 * The event table with the plan's columns added to every row, read piece by
 * piece (a log of millions of events is never one string), and how many
 * events each table matched.
 */
export async function joinedTableFile(events: File, delimiter: string, plan: LookupPlan, name: string, signal?: AbortSignal): Promise<{ file: File; rows: number; matched: number[] }> {
  const parts: string[] = [], matched = plan.steps.map(() => 0);
  let rows = 0, header = true, carry = "";
  const take = (text: string) => {
    const out: string[] = [];
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY)) {
      if (header) { header = false; out.push(record + lookupNames(plan).map((column) => delimiter + cell(column, delimiter)).join("")); continue; }
      rows += 1;
      const values = lookupValues(plan, csvHeaderNames(record, delimiter), matched);
      out.push(record + values.map((value) => delimiter + cell(value, delimiter)).join(""));
    }
    if (out.length) parts.push(out.join("\n"), "\n");
  };
  const reader = events.stream().pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    signal?.throwIfAborted();
    carry += value;
    if (carry.length < 1 << 22) continue;
    const end = completeRecordsEnd(carry);
    if (!end) continue;
    take(carry.slice(0, end));
    carry = carry.slice(end);
  }
  take(carry);
  const file = new File(parts, name, { type: delimiter === "\t" ? "text/tab-separated-values" : "text/csv" });
  ownColumns.set(file, plan.names.length);
  return { file, rows, matched };
}

/** Rows joined in memory (an Excel sheet, a JSON list): the event rows with the plan's columns after their own. */
export function joinedRows(plan: LookupPlan, rows: readonly string[][], matched?: number[]): string[][] {
  return rows.map((row) => [...plan.names.map((_, index) => row[index] ?? ""), ...lookupValues(plan, row, matched)]);
}

const count = (n: number) => n.toLocaleString("en-US");
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ");

/**
 * "Added to each event: the columns of cases.csv (“customer”, “segment”) by
 * “case_id”, of customers.csv (“region”) by “customer” (“id” there, through
 * cases.csv). 12 of 1,200 events have a case_id cases.csv does not hold."
 */
export function lookupNoticeText(info: LookupInfo, unit = "events"): string {
  if (!info.added.length) return "";
  const listed = info.added.map((table) => {
    const columns = table.columns.length > 6 ? `${quoted(table.columns.slice(0, 5))} and ${table.columns.length - 5} more` : quoted(table.columns);
    const by = `by “${table.column}”${table.via ? ` from ${table.via}` : ""}${table.key === table.column ? "" : ` (“${table.key}” there)`}`;
    return `${table.name} (${table.columns.length ? columns : "no further columns"}) ${by}`;
  });
  const misses = info.added.filter((table) => table.matched < info.rows).map((table) => {
    const missing = info.rows - table.matched;
    return `${count(missing)} of ${count(info.rows)} ${unit} ${missing === 1 ? "has" : "have"} no row in ${table.name}, so its columns are empty there.`;
  });
  const skipped = info.skipped.map((table) => `${table.name} was not added: it ${table.reason}.`);
  return [`Added to each event the columns of ${listed.join("; of ")}.`, ...misses, ...skipped].join(" ");
}
