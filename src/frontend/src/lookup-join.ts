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
import { guessCsvRoles, STEP_CODE } from "./csv-column-guess";
import { completeRecordsEnd } from "./csv-date-time";
import { withoutPreamble } from "./csv-preamble";
import { changeTime } from "./csv-activity-join";
import { bareWords, codesOfEvents } from "./code-lists";
import { gatheredLines, holdsLines } from "./case-lines";
import { calledTables, withoutKeyMark } from "./table-calls";
import { columnsOfPeople, peopleList, ROW_STAMP, saidOfPeople, whoseName } from "./people-tables";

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
export interface ParsedTable {
  /** Round LM-C296: columns with words in the place of some dates, which the steps' reader kept apart. */
  worded?: Array<{ column: string; words: string[]; as: string }>;
  name: string;
  /** Round LM-C227: what the columns of the other tables call it: "application" for loan_applications.csv. */
  called?: string;
  /** Its name without what all of them begin with, or what says how the file came about: "orders" for shop_orders.csv. */
  titled?: string;
  names: string[];
  rows: string[][];
  /**
   * Round LM-C30: a table too large to hold cell by cell (an ERP's case table of a million wide rows): its rows
   * as their record texts, split when an event needs one, and the columns that may be its key with their ids
   * (`rows` is empty then).
   */
  records?: { texts: string[]; delimiter: string; keys: KeyColumn[] };
  /** Round LM-C91: the rows it had before those of one case were gathered into one (case-lines.ts). */
  lines?: number;
  /** Round LM-C224: the tables whose columns its rows were given before they were gathered (the articles' products). */
  through?: string[];
  /** Round LM-C225: its column that says what happened in words, where it was given one (an SAP change document's). */
  steps?: string;
  /** Round LM-C226: its column that says what each row is, by a list of codes ("procedure_concept" of the procedures). */
  said?: string;
}

/** A column with one row per id: its index and the row of each id. */
export interface KeyColumn { index: number; ids: Map<string, number>; }

/** Tables up to this size are read cell by cell; larger ones record by record. */
export const LOOKUP_LIMIT = 64 << 20;
/** Round LM-C30: a table that describes the events larger than this (1 GB) is not added. */
export const LOOKUP_STREAM_LIMIT = 1 << 30;
/** Rows of a large table whose cells are compared to find the columns that may be its key. */
const KEY_SAMPLE_ROWS = 20000;
/** A large table's columns checked as its key over every row: the first that may be one. */
const LARGE_KEY_CANDIDATES = 4;

/** How many rows a table has. */
export const rowCount = (table: ParsedTable): number => table.records ? table.records.texts.length : table.rows.length;

/**
 * The fields of a delimited record at the `wanted` indices (ascending), read as
 * `csvHeaderNames` reads them but without building the fields before the last
 * wanted one char by char.
 */
export function fieldsAt(record: string, delimiter: string, wanted: readonly number[]): string[] {
  const out = wanted.map(() => "");
  if (!wanted.length) return out;
  const last = wanted[wanted.length - 1], n = record.length;
  let field = 0, at = 0, i = 0;
  while (field <= last && i <= n) {
    let value: string;
    if (record.charCodeAt(i) === 34 /* " */) {
      let j = i + 1, text = "";
      for (;;) {
        const quote = record.indexOf('"', j);
        if (quote < 0) { text += record.slice(j); j = n; break; }
        text += record.slice(j, quote);
        if (record.charCodeAt(quote + 1) === 34) { text += '"'; j = quote + 2; } else { j = quote + 1; break; }
      }
      const next = record.indexOf(delimiter, j), end = next < 0 ? n : next;
      value = end > j ? text + record.slice(j, end) : text;
      i = end + 1;
    } else {
      const next = record.indexOf(delimiter, i), end = next < 0 ? n : next;
      value = record.slice(i, end);
      i = end + 1;
    }
    if (field === wanted[at]) { out[at] = value; at += 1; }
    field += 1;
  }
  return out;
}

/** One row's cells (a large table's record split on demand). */
export function rowAt(table: ParsedTable, at: number): string[] {
  if (!table.records) return table.rows[at];
  return fieldsAt(table.records.texts[at], table.records.delimiter, table.names.map((_, index) => index));
}
/** Events whose values are compared with a table's ids before it is added. */
const SAMPLE_ROWS = 5000;

/** The same id however a tool wrote it: edge spaces, and "17.0" (a pandas or Excel number) for 17. */
export const idText = (value: string | undefined): string => {
  const text = (value ?? "").trim();
  return /^-?\d+\.0+$/.test(text) ? text.replace(/\.0+$/, "") : text;
};

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const singular = (word: string) => word.replace(/ies$/, "y").replace(/(ss|tus|x|ch|sh)es$/, "$1").replace(/(?<!s|i|tu)s$/, "");
/** "customers.csv", "Customers" (a sheet), "data.customers" (a JSON path): "customer". */
export const tableStem = (name: string): string => singular(plain(name.replace(/\.(csv|tsv|txt|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|json|jsonl|ndjson)(\.gz)?$/i, "").replace(/^.*[/.]/, "")));
const ID_WORD = /^(id|key|nr|no|num|number|code|ref|nummer)$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const CASE_TABLE = /case|fall|vorgang|order|auftrag|ticket|instance|trace|claim|application|antrag|request|incident|dossier|zaak|caso/;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}[ T]\d|^\d{1,2}[./]\d{1,2}[./]\d{2,4}\s+\d/;

/** What the other tables call it, else its own name. */
export const calledName = (table: string | Pick<ParsedTable, "name" | "called">): string => typeof table === "string" ? table : table.called ?? table.name;
/**
 * Whether an event column's name says it holds the ids of a table's key
 * column: the same name ("customer_id" and "customer_id"), or the table's name
 * before the key ("customer_id" or "CustomerID" for "id" in customers.csv), or
 * a key named after its table ("customer" for "customer_id").
 */
export function namesTheKey(column: string, key: string, table: string | Pick<ParsedTable, "name" | "called">): boolean {
  const c = plain(withoutKeyMark(column)), k = plain(key), stem = tableStem(calledName(table));
  if (!c || !k) return false;
  if (c === k) return true;
  if (ID_WORD.test(k) && stem && (c === stem + k || c === stem || c === `${stem}s${k}` || c === k + stem)) return true;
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
  /**
   * The table's columns added, by index, and their names in the log; `chars`
   * is a cell's mean length on the sampled events (what a column costs the
   * server), and a `hidden` column is left out of the log but still lends its
   * ids to a table added through it (round LM-C30: the added columns chosen).
   */
  added: Array<{ index: number; name: string; chars: number; hidden?: boolean; single?: string }>;
  /** The table's row (its index) by id. */
  byId: Map<string, number>;
  /** Share of the sampled events whose value the table holds. */
  share: number;
}

export interface LookupPlan {
  /** The event table's own columns. */
  names: string[];
  steps: LookupStep[];
  /** Tables not added, with why (as a clause: "shares no ids with events.csv"). */
  skipped: Array<{ name: string; reason: string; part?: boolean; /** A calendar, whose days the events tell themselves. */ calendar?: boolean }>;
}

/** Columns whose every filled value is different (and filled in nearly every row): a table's ids, with the row of each. */
function keyColumnsOf(names: readonly string[], count: number, cells: (index: number) => Iterable<string | undefined>): KeyColumn[] {
  const keys: KeyColumn[] = [];
  for (let index = 0; index < names.length; index += 1) {
    if (!names[index].trim()) continue;
    const seen = new Map<string, number>();
    let filled = 0, unique = true, dates = 0, row = 0;
    for (const cell of cells(index)) {
      const value = idText(cell);
      row += 1;
      if (!value) continue;
      filled += 1;
      if (DATE_LIKE.test(value)) dates += 1;
      if (seen.has(value)) { unique = false; break; }
      seen.set(value, row - 1);
    }
    if (unique && filled > 0 && filled >= count * 0.9 && dates < filled / 2) keys.push({ index, ids: seen });
  }
  return keys;
}

function* columnOf(rows: readonly string[][], index: number): Iterable<string | undefined> { for (const row of rows) yield row[index]; }

const keyCache = new WeakMap<ParsedTable, KeyColumn[]>();
/** A table's columns with one row per id. */
export function keyColumns(table: ParsedTable): KeyColumn[] {
  if (table.records) return table.records.keys;
  let keys = keyCache.get(table);
  if (!keys) keyCache.set(table, keys = keyColumnsOf(table.names, table.rows.length, (index) => columnOf(table.rows, index)));
  return keys;
}

/** Whether a column of the table says in words what each key stands for. */
const saysWords = (table: ParsedTable, key: number): boolean => table.names.some((name, index) => {
  if (index === key || !name.trim() || table.records) return false;
  const texts = table.rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
  return texts.length >= 2 && texts.length >= table.rows.length * 0.8 && texts.every((text) => /\p{L}{3}/u.test(text)) && new Set(texts).size >= texts.length * 0.8;
});

/**
 * Round LM-C224: a table's rows with the columns of those `others` they name by an id (an order's articles and the
 * products), and which these are. `key` is the column of the case.
 */
function withTheirOwn(table: ParsedTable, key: number, others: readonly ParsedTable[]): { table: ParsedTable; of: ParsedTable[] } {
  const names = [...table.names], of: ParsedTable[] = [];
  let rows = table.rows;
  // Round LM-C225: again as long as one is found: an article's category is told by its product, whichever table comes first.
  const next = () => { for (const other of others) {
    if (other.records || of.includes(other)) continue;
    let found: { column: number; key: KeyColumn } | undefined;
    for (const own of keyColumns(other)) {
      const column = names.findIndex((name, index) => index !== key && !ID_WORD.test(plain(name)) && namesTheKey(name, other.names[own.index], other));
      if (column < 0) continue;
      let filled = 0, held = 0;
      for (const row of rows) { const id = idText(row[column]); if (!id) continue; filled += 1; if (own.ids.has(id)) held += 1; }
      if (filled && held >= filled * 0.5) { found = { column, key: own }; break; }
    }
    if (!found) continue;
    const { column, key: own } = found, taken = new Set(names.map(plain));
    const added = other.names.flatMap((name, index) => index === own.index || !name.trim() || ROW_STAMP.test(name.trim().toLowerCase()) ? [] : [index]);
    for (const index of added) { const name = other.names[index].trim(); names.push(taken.has(plain(name)) ? `${tableStem(other.name) || "table"}.${name}` : name); }
    rows = rows.map((row) => { const at = own.ids.get(idText(row[column])), whole = at === undefined ? undefined : other.rows[at]; return [...row, ...added.map((index) => whole?.[index] ?? "")]; });
    of.push(other);
    return true;
  } return false; };
  while (next());
  return { table: of.length ? { ...table, names, rows, through: of.map(({ name }) => name) } : table, of };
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
const CALENDAR_WORD = /^(year|quarter|month(name|no|number)?|week(no|number)?|weekday(name)?|day|day(name|number)|day(of|in)(week|month|year)|is(weekend|holiday|workday)|jahr|quartal|monat|woche|kalenderwoche|wochentag|tag|annee|trimestre|mois|semaine|jour|ano|mes|semana|dia)$/;
const DAY = 86_400_000;
/**
 * Round LM-C225: the calendar of a data warehouse ("dim_date" with date, year, month and weekday) says of each event's day what
 * its own time says. Its "date" at midnight was read as each step's start, and the hours since as work.
 */
function calendarOf(table: ParsedTable, joined: readonly (readonly string[] | undefined)[], times: readonly string[]): boolean {
  if (table.names.filter((name) => CALENDAR_WORD.test(plain(name))).length < 2) return false;
  const day = (text: string) => Math.floor(changeTime(/^\d{8}$/.test(text) ? text.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3") : text) / DAY);
  return table.names.some((_, index) => {
    let filled = 0, same = 0;
    joined.forEach((row, at) => { const said = day((row?.[index] ?? "").trim()), own = day((times[at] ?? "").trim()); if (Number.isFinite(said) && Number.isFinite(own)) { filled++; if (said === own) same++; } });
    return filled >= 0.5 * joined.length && same >= 0.95 * filled;
  });
}

export function planLookups(names: readonly string[], rows: readonly string[][], tables: readonly ParsedTable[], eventsName: string): LookupPlan {
  const own = names.map((name) => name.trim());
  tables = calledTables(tables, [{ name: eventsName, names: own }]);
  const roles = guessCsvRoles(own, rows.slice(0, 200)), caseColumn = roles.caseColumn;
  // Columns to look ids up in: the events' own, then those the added tables bring. Not the activity or the time:
  // a report's count per activity ("Summary") describes the log, not its events.
  // Round LM-C121: but a sheet that says what its codes mean ("S10", "Received") names the steps.
  const codes = roles.activityColumn === undefined ? -1 : own.indexOf(roles.activityColumn), coded = codes >= 0 && rows.length > 0 && rows.every((row) => !idText(row[codes]) || STEP_CODE.test(idText(row[codes])));
  const columns = own.map((name, index) => ({ name, values: name === roles.activityColumn && !coded || name === roles.timestampColumn ? [] : rows.map((row) => idText(row[index])) }));
  const when = roles.timestampColumn === undefined ? -1 : own.indexOf(roles.timestampColumn);
  const plan: LookupPlan = { names: own, steps: [], skipped: [] };
  const taken = new Set(own);
  const ownNames = new Set(own.map(plain).filter(Boolean));
  let pending = [...tables];
  // Round LM-C83: a ticket's table and its history have their id, status and date in common; the history's "ticket_id"
  // says that the tickets are what it is about, not more of it. Their title, category and priority were left out.
  const about = (table: ParsedTable) => keyColumns(table).some((key) => columns.some((column) => {
    if (plain(column.name) === plain(table.names[key.index]) || !namesTheKey(column.name, table.names[key.index], table)) return false;
    const filled = column.values.filter(Boolean);
    return filled.length > 0 && filled.filter((value) => key.ids.has(value)).length >= filled.length / 2;
  }));
  // Round LM-C225: a hospital's triage measures what the vital signs do later, once a stay: a row per case without a date is
  // no more of the events.
  const ofCases = (table: ParsedTable) => { const cases = columns.find((column) => column.name === caseColumn)?.values.filter(Boolean) ?? [];
    return rowCount(table) >= 5 && new Set(cases).size <= 0.7 * cases.length && !(table.records?.texts.slice(0, 50) ?? table.rows.slice(0, 50).flat()).some((value) => /\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2}/.test(value))
      && keyColumns(table).some((key) => plain(table.names[key.index]) === plain(caseColumn ?? "")); };
  for (const table of tables) {
    const shared = table.names.filter((name) => ownNames.has(plain(name))).length;
    if (shared * 2 > Math.min(ownNames.size, table.names.filter((name) => name.trim()).length) && !about(table) && !ofCases(table)) {
      plan.skipped.push({ name: table.name, reason: `has mostly the columns of ${eventsName}`, part: true });
      pending = pending.filter((other) => other !== table);
    }
  }
  const settle = () => { for (let progress = true; progress && pending.length;) {
    progress = false;
    for (const table of [...pending]) {
      let best: { column: number; key: number; score: [number, number, number] } | null = null;
      const keys = keyColumns(table);
      for (const { index: key, ids } of keys) {
        let numeric = true;
        for (const id of ids.keys()) if (!NUMBER.test(id)) { numeric = false; break; }
        columns.forEach((column, index) => {
          const filled = column.values.filter(Boolean);
          if (!filled.length) return;
          // Round LM-C74: two tables' own "id" (machines and products, each numbered from 1) name nothing in each other.
          const ownId = numeric && ID_WORD.test(plain(column.name)) && ID_WORD.test(plain(table.names[key])) && index < own.length && new Set(filled).size === filled.length && tableStem(eventsName) !== tableStem(table.name);
          const named = !ownId && namesTheKey(column.name, table.names[key], table);
          // Round LM-C226: "id_assessment", taken for the step where nothing else is one, still leads to the assessments.
          if (index === codes && !(named && (saysWords(table, key) || /^id(?=[_A-Z -])|(?:[_ -]id|I[Dd])$/.test(column.name.trim())))) return;
          // Plain numbers match by chance (an order number against a product number): only under a name that says so,
          // or a case table's (cases.csv, "Case number") numbers against the case column.
          // Round LM-C89: or long ones that nearly all of the events' rows share ("run_id" of jobs.csv and the "databaseId" of runs.csv).
          const long = () => /(id|key|nr|no|number|ref)$/i.test(column.name.trim()) && filled.every((value) => /^\d{7,}$/.test(value)) && new Set(filled).size >= 10 && filled.filter((value) => ids.has(value)).length >= filled.length * 0.95;
          if (!named && numeric && !(column.name === caseColumn && CASE_TABLE.test(`${plain(table.name)} ${plain(table.names[key])}`)) && !long()) return;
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
      const byId = keys.find((key) => key.index === chosen.key)!.ids;
      const source = columns[chosen.column];
      // The table's row of each sampled event (split once: a large table's rows are records).
      const sampled = source.values.map((id) => { const at = id ? byId.get(id) : undefined; return at === undefined ? undefined : rowAt(table, at); });
      if (when >= 0 && calendarOf(table, sampled, rows.map((row) => row[when] ?? ""))) {
        plan.skipped.push({ name: table.name, reason: "only says of each day what the events' own times say", calendar: true });
        pending = pending.filter((other) => other !== table);
        progress = true;
        continue;
      }
      const added: LookupStep["added"] = [], words = bareWords(table), said = whoseName(source.name);
      table.names.forEach((raw, index) => {
        // Round LM-C226: the "name" of a status is the ticket's "status", as its "status_id" is.
        const name = index === words && said !== source.name.trim() ? taken.has(said) ? `${said} name` : said : raw.trim();
        if (index === chosen.key || !name) return;
        // A column the events already carry with the same values ("customer" in both) is not added twice.
        const same = columns.find((column) => plain(column.name) === plain(name));
        if (same && sampled.every((row, at) => !row || idText(row[index]) === same.values[at])) return;
        let shown = taken.has(name) ? `${tableStem(table.name) || "table"}.${name}` : name;
        for (let n = 2; taken.has(shown); n += 1) shown = `${name} (${n})`;
        taken.add(shown);
        let length = 0, found = 0, single: string | undefined, several = false;
        for (const row of sampled) if (row) {
          const value = (row[index] ?? "").trim();
          length += value.length; found += 1;
          if (value && !several) { if (single === undefined) single = value; else if (single !== value) several = true; }
        }
        // One value on every sampled event ("EUR"): named so that the column can be left out first.
        added.push({ index, name: shown, chars: found ? length / found : 0, ...(single !== undefined && !several ? { single } : {}) });
      });
      plan.steps.push({ table, column: source.name, key: table.names[chosen.key].trim(), added, byId, share: chosen.score[1] });
      for (const { index, name } of added) columns.push({ name, values: sampled.map((row) => idText(row?.[index])) });
      pending = pending.filter((other) => other !== table);
      progress = true;
    }
  } };
  // Round LM-C226: "from_status_id" and "to_status_id" of the events, both numbers of one list of codes. It may still say more of
  // the tickets, whose "status_id" is the one they have now.
  const listing = new Set<ParsedTable>();
  for (const table of pending) {
    const codes = codesOfEvents(own, rows, table);
    if (!codes) continue;
    const listed = { name: table.name, names: [codes.keyName, "name"], rows: [...codes.words].map(([id, words]) => [id, words]) }, byId = new Map(listed.rows.map(([id], place) => [id, place]));
    for (const index of codes.columns) {
      const column = own[index], values = rows.map((row) => idText(row[index])), found = values.flatMap((id) => codes.words.has(id) ? [codes.words.get(id)!] : []);
      let name = whoseName(column);
      for (let n = 2, first = name; taken.has(name); n += 1) name = n === 2 ? `${first} name` : `${first} name ${n}`;
      taken.add(name);
      plan.steps.push({ table: listed, column, key: codes.keyName, byId, share: found.length / Math.max(1, values.filter(Boolean).length), added: [{ index: 1, name, chars: found.reduce((sum, text) => sum + text.length, 0) / Math.max(1, found.length) }] });
    }
    listing.add(table);
  }
  settle();
  // Round LM-C91: a table with several rows a case (an order's articles, its payments) adds them gathered into one; what
  // it brings may lead to another table (the articles' seller).
  const caseValues = new Set(columns.find((column) => column.name === caseColumn)?.values.filter(Boolean));
  const told = new Set<ParsedTable>();
  const gathered = caseColumn && caseValues.size ? pending.map((table) => {
    if (!holdsLines(table)) return table;
    const key = table.names.findIndex((name) => {
      if (plain(name) !== plain(caseColumn) && !namesTheKey(name, caseColumn, eventsName)) return false;
      const at = table.names.indexOf(name), held = new Set(table.rows.map((row) => idText(row[at])));
      return [...caseValues].filter((id) => held.has(id)).length >= caseValues.size / 2;
    });
    if (key < 0) return table;
    // Round LM-C224: an order of three articles has three product ids, which name no product: each article is given
    // what its product's table says of it first ("Shoes, Bags").
    const lines = withTheirOwn(table, key, pending.filter((other) => other !== table && !told.has(other)));
    for (const other of lines.of) told.add(other);
    return gatheredLines(lines.table, key);
  }) : pending;
  if (gathered.some((table, at) => table !== pending[at])) { pending = gathered.filter((_, at) => !told.has(pending[at])); settle(); }
  // Round LM-C224: "author_id" and "assignee_id" are numbers of users.csv, although neither is called after it: each is
  // given that person's name.
  // Who did the most of the events is described, too: the department of an incident's agent, not of who opened it.
  for (const table of tables) {
    const people = plan.skipped.some(({ name }) => name === table.name) ? null : peopleList(table);
    if (!people) continue;
    const joined = plan.steps.some((step) => step.table === table);
    const at = columnsOfPeople(columns.map(({ name }) => name), rows.map((_, row) => columns.map(({ values }) => values[row] ?? "")), table, people)
      .filter((index) => !plan.steps.some((step) => step.table === table && step.column === columns[index].name));
    const filled = (index: number) => columns[index].values.filter(Boolean).length, said = saidOfPeople(table);
    const doer = joined ? undefined : at.filter((index) => index < own.length).sort((x, y) => filled(y) - filled(x) || x - y)[0];
    for (const index of at) {
      const { name: column, values } = columns[index], list = [...people.names];
      const free = (wished: string, other: string) => { let name = taken.has(wished) ? other : wished; for (let n = 2, first = name; taken.has(name); n += 1) name = `${first} (${n})`; taken.add(name); return name; };
      const named = whoseName(column), shown = free(named, `${named} name`), row = new Map(said.rows.map((cells) => [cells[0], cells]));
      const more = index === doer ? said.names.slice(1).map((name, place) => ({ from: place + 1, name: free(name.trim(), `${named} ${name.trim()}`) })) : [];
      const listed = { name: table.name, names: [people.keyName, shown, ...more.map(({ name }) => name)], rows: list.map(([id, name]) => [id, name, ...more.map(({ from }) => row.get(name)?.[from] ?? "")]) };
      const byId = new Map(list.map(([id], place) => [id, place])), found = values.flatMap((id) => { const place = id ? byId.get(id) : undefined; return place === undefined ? [] : [listed.rows[place]]; });
      plan.steps.push({
        table: listed, column, key: people.keyName, byId, share: found.length / Math.max(1, filled(index)),
        added: listed.names.slice(1).map((name, place) => ({ index: place + 1, name, chars: found.reduce((sum, cells) => sum + cells[place + 1].length, 0) / Math.max(1, found.length) })),
      });
    }
    if (at.length) pending = pending.filter((other) => other !== table);
  }
  for (const table of pending) if (!listing.has(table))
    plan.skipped.push({ name: table.name, reason: keyColumns(table).length ? `shares no ids with ${eventsName}` : "has no column with one row per id" });
  return plan;
}

/** The values the plan adds to one event (its own cells `fields`), in the order of the added columns. */
export function lookupValues(plan: LookupPlan, fields: readonly string[], matched?: number[]): string[] {
  const values = new Map<string, string>();
  const out: string[] = [];
  plan.steps.forEach((step, stepAt) => {
    const own = plan.names.indexOf(step.column);
    const at = step.byId.get(idText(own >= 0 ? fields[own] : values.get(step.column)));
    const row = at === undefined ? undefined : rowAt(step.table, at);
    if (row && matched) matched[stepAt] += 1;
    for (const { index, name, hidden } of step.added) { const value = row?.[index] ?? ""; values.set(name, value); if (!hidden) out.push(value); }
  });
  return out;
}

/** The names of the columns the plan adds, in order. */
export const lookupNames = (plan: LookupPlan): string[] => plan.steps.flatMap((step) => step.added.filter((column) => !column.hidden).map((column) => column.name));

/** What was added to an opened log, for the Event log's note. */
export interface LookupInfo {
  events: string;
  rows: number;
  added: Array<{
    name: string; column: string; key: string; columns: string[]; matched: number; via?: string;
    /** Round LM-C30: every column the table can add, with a cell's mean length, to choose from. */
    choices?: Array<{ name: string; chars: number; single?: string }>;
    /** Round LM-C91: its rows, where those of one case were gathered into one. */
    lines?: number;
    /** Round LM-C224: the tables its rows were given the columns of first. */
    through?: string[];
  }>;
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
      ...(step.table.lines ? { lines: step.table.lines } : {}),
      ...(step.table.through ? { through: step.table.through } : {}),
      columns: step.added.filter((column) => !column.hidden).map((column) => column.name),
      choices: step.added.map(({ name, chars, single }) => ({ name, chars, ...(single !== undefined ? { single } : {}) })),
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

const megabytes = (bytes: number) => `${Math.round(bytes / (1 << 20)).toLocaleString("en-US")} MB`;

/**
 * A table read whole (one that adds columns), or why it is not. One larger
 * than `LOOKUP_LIMIT` is kept as its records and split when an event needs a
 * row (`largeTable`); `limit` caps the size read at all.
 */
export async function readTable(name: string, file: File, signal?: AbortSignal, limit = LOOKUP_STREAM_LIMIT): Promise<ParsedTable | string> {
  if (file.size > Math.min(limit, LOOKUP_STREAM_LIMIT))
    return file.size > LOOKUP_STREAM_LIMIT ? `is larger than ${megabytes(LOOKUP_STREAM_LIMIT)} (${megabytes(file.size)})` : `is larger than the events (${megabytes(file.size)} against ${megabytes(limit)})`;
  if (file.size > LOOKUP_LIMIT) return largeTable(name, await headedTable(file), signal);
  const text = await (await headedTable(file)).text();
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (records.length < 2) return "has no rows";
  const delimiter = delimiterForHeader(file.name, records[0], records.slice(1, 21)) ?? ",";
  return { name, names: csvHeaderNames(records[0], delimiter).map((field) => field.trim()), rows: records.slice(1).map((record) => csvHeaderNames(record, delimiter)) };
}

/**
 * Round LM-C30: a table over 64 MB that describes the events (an ERP's case
 * table of a million wide rows), read piece by piece and kept as its records:
 * the columns that may be its key are found on its first rows and checked over
 * all of them, and a row is split into cells only when an event needs it.
 */
async function largeTable(name: string, file: File, signal?: AbortSignal): Promise<ParsedTable | string> {
  const texts: string[] = [];
  let header: string | null = null, carry = "";
  const take = (text: string) => {
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY)) {
      if (header === null) header = record; else texts.push(record);
    }
  };
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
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
  if (header === null || !texts.length) return "has no rows";
  const delimiter = delimiterForHeader(file.name, header, texts.slice(0, 20)) ?? ",";
  const names = csvHeaderNames(header, delimiter).map((field) => field.trim());
  const all = names.map((_, index) => index);
  // Columns unique over the first rows, those named as ids first, then checked over every row.
  const head = texts.slice(0, KEY_SAMPLE_ROWS).map((text) => fieldsAt(text, delimiter, all));
  const candidates = keyColumnsOf(names, head.length, (index) => columnOf(head, index)).map((key) => key.index)
    .sort((a, b) => Number(!/(id|key|nr|no|num|number|code|ref|nummer)$/i.test(names[b].replace(/[^a-z0-9]/gi, ""))) - Number(!/(id|key|nr|no|num|number|code|ref|nummer)$/i.test(names[a].replace(/[^a-z0-9]/gi, ""))) || a - b)
    .slice(0, LARGE_KEY_CANDIDATES).sort((a, b) => a - b);
  // One pass over every row for all candidates (as keyColumnsOf checks one column).
  const checks = candidates.map((index) => ({ index, ids: new Map<string, number>(), filled: 0, dates: 0, unique: true }));
  for (let row = 0; row < texts.length && checks.some((check) => check.unique); row += 1) {
    const cells = fieldsAt(texts[row], delimiter, candidates);
    checks.forEach((check, at) => {
      if (!check.unique) return;
      const value = idText(cells[at]);
      if (!value) return;
      check.filled += 1;
      if (DATE_LIKE.test(value)) check.dates += 1;
      if (check.ids.has(value)) { check.unique = false; check.ids.clear(); } else check.ids.set(value, row);
    });
    if ((row & 0x3ffff) === 0) signal?.throwIfAborted();
  }
  const keys: KeyColumn[] = checks.filter((check) => check.unique && check.filled >= texts.length * 0.9 && check.dates < check.filled / 2).map(({ index, ids }) => ({ index, ids }));
  return { name, names, rows: [], records: { texts, delimiter, keys } };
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
  // Round LM-C30: only the event cells that hold ids are read, and each table row's added cells are written once
  // (a case's events share them): a million events with eleven columns from a large order table 7.0 s -> 3.4 s.
  const own = plan.steps.map((step) => plan.names.indexOf(step.column));
  const wanted = [...new Set(own.filter((index) => index >= 0))].sort((a, b) => a - b);
  const slot = own.map((index) => wanted.indexOf(index));
  const chained = new Set(plan.steps.map((step) => step.column));
  const suffixes = plan.steps.map(() => new Map<number, string>());
  const shown = plan.steps.map((step) => step.added.filter((column) => !column.hidden));
  const empty = shown.map((columns) => delimiter.repeat(columns.length));
  const values = new Map<string, string>();
  const suffixOf = (cells: readonly string[]): string => {
    let suffix = "";
    plan.steps.forEach((step, at) => {
      const id = slot[at] >= 0 ? cells[slot[at]] : values.get(step.column);
      const index = step.byId.get(idText(id));
      if (index === undefined) {
        suffix += empty[at];
        for (const column of step.added) if (chained.has(column.name)) values.set(column.name, "");
        return;
      }
      matched[at] += 1;
      let text = suffixes[at].get(index);
      const row = text === undefined || step.added.some((column) => chained.has(column.name)) ? rowAt(step.table, index) : undefined;
      if (text === undefined) suffixes[at].set(index, text = shown[at].map((column) => delimiter + cell(row![column.index] ?? "", delimiter)).join(""));
      suffix += text;
      if (row) for (const column of step.added) if (chained.has(column.name)) values.set(column.name, row[column.index] ?? "");
    });
    return suffix;
  };
  const take = (text: string) => {
    const out: string[] = [];
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY)) {
      if (header) { header = false; out.push(record + lookupNames(plan).map((column) => delimiter + cell(column, delimiter)).join("")); continue; }
      rows += 1;
      out.push(record + suffixOf(fieldsAt(record, delimiter, wanted)));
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
const quotedless = (names: readonly string[]) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ");

/**
 * "Added to each event: the columns of cases.csv (“customer”, “segment”) by
 * “case_id”, of customers.csv (“region”) by “customer” (“id” there, through
 * cases.csv). 12 of 1,200 events have a case_id cases.csv does not hold."
 */
export function lookupNoticeText(info: LookupInfo, unit = "events"): string {
  // Round LM-C224: what is not in the log is said first, not at the end of a folded note.
  const skipped = info.skipped.map((table) => `${table.name} was left out: it ${table.reason}.`);
  if (!info.added.length) return skipped.join(" ");
  const listed = info.added.map((table) => {
    const shownColumns = table.columns.length > 6 ? `${quoted(table.columns.slice(0, 5))} and ${table.columns.length - 5} more` : quoted(table.columns);
    // Round LM-C30: columns chosen: how many were left out.
    const left = (table.choices?.length ?? 0) - table.columns.length;
    const columns = left > 0 ? `${table.columns.length ? `${shownColumns}; ` : ""}${left === 1 ? "one of its columns" : `${left} of its columns`} left out` : shownColumns;
    const by = `by “${table.column}”${table.via ? ` from ${table.via}` : ""}${table.key === table.column ? "" : ` (“${table.key}” there)`}`;
    return `${table.name} (${table.columns.length || left > 0 ? columns : "no further columns"}) ${by}`;
  });
  const misses = info.added.filter((table) => table.matched < info.rows).map((table) => {
    const missing = info.rows - table.matched;
    return `${count(missing)} of ${count(info.rows)} ${unit} ${missing === 1 ? "has" : "have"} no row in ${table.name}, so its columns are empty there.`;
  });
  const lines = info.added.filter((table) => table.lines).map((table) => `The rows of ${table.name} (${count(table.lines!)})${table.through ? `, each with what ${quotedless(table.through)} ${table.through.length > 1 ? "say" : "says"} of it,` : ""} are put together for each “${table.column}”: amounts are added up, other values listed.`);
  return [...skipped, `Added to each event the columns of ${listed.join("; of ")}.`, ...lines, ...misses].join(" ");
}
