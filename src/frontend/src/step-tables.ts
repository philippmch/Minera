// Round LM-C74: tables that each hold one step of a process, opened as one log.
//
// An ERP, a shop or a home-made database has no event log: orders.csv has the
// orders and when each was placed, deliveries.csv the deliveries and their
// order, invoices.csv, payments.csv with the invoice they pay. Opened together
// they were refused ("deliveries.csv has no column with one row per id"), or
// one of them became the events and the others its columns. Now each date in
// each table is a step of the case the tables share: an order is delivered
// twice, invoiced once and paid through its invoice. Which table holds the
// cases, and how each other one leads to it (its own column, through another
// table, or the other way round), is told by the names of the id columns and
// by the ids in them.
import { suggestCsvColumns } from "./app-logic";
import { changeTime } from "./csv-activity-join";
import { guessCsvRoles, personNamed } from "./csv-column-guess";
import { joinedDayClock, splitDateTimeColumns } from "./csv-date-time";
import { dashedDate, isFillerDate, stepByColumns, stepNameOf, tableDates } from "./csv-milestones";
import { DATE_WORD, nameWords, PREFIX_WORD } from "./csv-step-pairs";
import { idText, joinedRows, keyColumns, lookupInfo, lookupNames, namesTheKey, planLookups, type KeyColumn, type LookupInfo, type ParsedTable } from "./lookup-join";
import { saidOfPeople, withNamesOfPeople, type NamedPeople } from "./people-tables";
import { inChunks, wholly, type Slices } from "./slices";
import { sapDate, sapDateName, sapDocument, sapStepWords } from "./sap-codes";

/** Rows of a table read to tell its dates and columns. */
const SAMPLE = 1000;
/** Tables read whole at most, all together. */
export const STEP_TABLE_ROWS = 1_000_000;
/** The share of a table's rows that must name a case (or a row of the table leading to it). */
const LINKED = 0.5;

/** A table that names people, places or goods: its dates (a customer since 2019) are no steps of an order. */
const MASTER = /^(customer|client|kunde|debitor|kreditor|supplier|vendor|lieferant|product|material|article|artikel|sku|user|employee|mitarbeiter|staff|person|people|contact|department|abteilung|team|plant|werk|location|store|warehouse|lager|country|region|city|category|calendar|currency|price|address|partner|company)$/;
/** Words of a file's name that do not say what its rows are. */
const FILE_WORD = /^(export|exports|extract|dataset|table|tables|tabelle|data|daten|list|liste|report|full|final|new|copy|raw|dump|dbo|public|tbl|dim|fact|csv|json|api|response|result|results|\d+)$/;
/** Dates of a row being written down: the step is the table's ("Invoice created"). */
const WRITTEN: Readonly<Record<string, string>> = {
  created: "created", creation: "created", create: "created", entered: "entered", entry: "entered", recorded: "recorded", registered: "registered", registration: "registered",
  posted: "posted", posting: "posted", booked: "booked", booking: "booked", issued: "issued", issue: "issued", erstellt: "erstellt", angelegt: "angelegt", gebucht: "gebucht", document: "", doc: "", beleg: "", belegdatum: "",
};
/** A word that says what was done to something, not to what ("approved", "paid"). */
const DONE = /^(\p{L}+ed|paid|sent|made|done|begun|put|cut|set|gone|written|taken|given|sold|bought|built|left|seen|won|lost)$/u;

/** A table of what happened to something, one row a change ("status_history.csv", "order_events"), and the column that says what it became. */
const HISTORY = /^(history|histories|historie|verlauf|log|logs|audit|protokoll|status|statuses|state|states|stage|stages|change|changes|transition|transitions|event|events|tracking)$/;
const BECAME = [/^(new|to|neuer?)(status|state|stage|phase|step)$/, /^(status|state|stage|phase|step|zustand)(name|code|to|new)?$/, /^(event|action|change|transition)(type|name)?$/, /^(new|to)(value|string)?$/];

export interface StepTable {
  name: string;
  rows: number;
  /** The steps read from it. */
  steps: string[];
  /** Its column that leads to the case, and the table it leads through (none: straight to the case). */
  column: string;
  via?: string;
  /** Rows that name no known case. */
  unlinked: number;
}

export interface StepTablesInfo {
  caseColumn: string;
  tables: StepTable[];
  /** The file's name for the case column where `caseColumn` does not say it is one. */
  caseAs?: string;
  /** The table with a row per case, if any. */
  caseTable?: string;
  /** Tables that give no step, with why. */
  skipped: Array<{ name: string; reason: string }>;
  /** Dates without a time of day, on a day the case has steps with one, stand after those steps. */
  dayPlaced: number;
  /** Dates that could not be read. */
  unread: number;
  /** Round LM-C224: columns that hold names in place of numbers, and the lists of people these are from. */
  named?: NamedPeople[];
}

export interface StepTablesLog {
  names: string[];
  rows: string[][];
  info: StepTablesInfo;
}

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const singular = (word: string) => /ungen$/i.test(word) ? word.slice(0, -2) : /^auftr(ae|ä)ge$/i.test(word) ? "Auftrag" : word.replace(/ies$/i, "y").replace(/(ss|tus|x|ch|sh)es$/i, "$1").replace(/([^s])s$/i, "$1");
const ID_ONLY = /^(id|key|nr|no|num|number|code|ref|nummer|uuid|guid)$/;
const ID_LIKE = /(id|key|nr|no|num|number|nummer|ref|code|belnr|vbeln|ebeln|aufnr)$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** What a row of the table is: "sales_orders_2024.csv" -> "Sales order", "Deliveries" -> "Delivery". */
export function tableNoun(name: string): string {
  const file = name.replace(/\.(csv|tsv|txt|xlsx|xlsm|xlsb|xls|ods|parquet|json|jsonl|ndjson)(\.gz)?/gi, "").replace(/^.*[/\\.]/, "");
  const sap = sapDocument(file);
  if (sap) return sap;
  const words = file.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s_\-.()]+/).filter((word) => word && !FILE_WORD.test(plain(word)));
  if (!words.length) return file || name;
  const last = words.length - 1;
  const text = words.map((word, at) => at === last ? singular(word) : word).map((word) => /^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The step a date column of a table stands for: "Invoice" for invoice_date, "Invoice created" for created_at, "Order approved" for approved_at. */
export function tableStepName(column: string, noun: string): string {
  const sap = sapDate(column, noun);
  if (sap !== undefined) return sap ? `${noun} ${sap}` : noun;
  const words = nameWords(column);
  while (words.length > 1 && PREFIX_WORD.test(words[0])) words.shift();
  const said = words.filter((word) => !DATE_WORD.test(word)), what = nameWords(noun);
  if (!said.length) return noun;
  if (said.length === 1) {
    const word = said[0], written = WRITTEN[word];
    if (written !== undefined) return written ? `${noun} ${written}` : noun;
    // "paid_at" of a payment, "shipped_on" of a shipment: the row itself.
    const own = what[what.length - 1] ?? "";
    if (singular(word) === own || word.slice(0, 4) === own.slice(0, 4) && own.length > 3 || word === "paid" && own === "payment") return noun;
    if (DONE.test(word)) return `${noun} ${word}`;
  }
  if (said.map(singular).join(" ") === what.join(" ")) return noun;
  return stepNameOf(column);
}

interface Source {
  table: ParsedTable;
  noun: string;
  master: boolean;
  dates: string[];
  /** Columns that name rows, each with its ids (no date is one: "20250304" is another number on every row, too). */
  keys: KeyColumn[];
  dated: ReadonlySet<string>;
  /** An event table's own column of steps, at its one date. */
  activity?: string;
  /** What a code in that column means. */
  words?: (code: string) => string;
  /** The column with the time of day of a date. */
  clocks: ReadonlyMap<string, string>;
  resource?: string;
  dayFirst: boolean;
  /** When its first step typically was. */
  start: number;
}

/** The columns that make an SAP document number whole, in the order SAP writes them: the number starts anew each year, in every company. */
const NUMBER_WITHIN: ReadonlyArray<readonly [string, readonly string[]]> = [["belnr", ["gjahr", "bukrs"]], ["mblnr", ["mjahr"]]];
/**
 * Round LM-C75: SAP's accounting and material documents are named by a number and its year (and company): invoice
 * 5100000012 of 2024 and that of 2025 were one, with the steps of both. Where a number stands for several, it is
 * written with what tells them apart ("5100000012 2024") in every table that has those columns.
 */
export function wholeNumbers(tables: readonly ParsedTable[]): readonly ParsedTable[] {
  let out = tables;
  for (const [number, parts] of NUMBER_WITHIN) for (const part of parts) {
    const places = tables.map((table) => { const names = table.names.map(plain); return [names.indexOf(number), names.indexOf(part)] as const; });
    // A table without the year could no longer be matched by its number.
    if (!places.some(([at]) => at >= 0) || places.some(([at, year]) => at >= 0 && year < 0)) continue;
    const several = tables.some((table, index) => {
      const [at, year] = places[index], first = new Map<string, string>();
      return at >= 0 && table.rows.some((row) => { const id = idText(row[at]), value = idText(row[year]), known = first.get(id); if (!id || !value) return false; if (known === undefined) { first.set(id, value); return false; } return known !== value; });
    });
    if (!several) continue;
    out = out.map((table, index) => { const [at, year] = places[index]; return at < 0 ? table : { ...table, rows: table.rows.map((row) => { const value = idText(row[year]); return row[at]?.trim() && value ? row.map((cell, i) => i === at ? `${idText(cell)} ${value}` : cell) : row; }) }; });
  }
  return out;
}

/** Row by row the case of a table, "" for none. */
interface Link { cases: string[]; column: string; via?: number; reverse: boolean }

const idCache = new WeakMap<ParsedTable, Map<number, string[]>>();
/** A column's ids, row by row (each way the tables may lead to each other asks for the same ones again). */
function columnIds(table: ParsedTable, index: number): string[] {
  let columns = idCache.get(table);
  if (!columns) idCache.set(table, columns = new Map());
  let ids = columns.get(index);
  if (!ids) columns.set(index, ids = table.rows.map((row) => idText(row[index])));
  return ids;
}
const filledCache = new WeakMap<Link, number>();
/** How many of a table's rows lead to a case. */
function linkedRows(link: Link): number {
  let rows = filledCache.get(link);
  if (rows === undefined) { rows = 0; for (const id of link.cases) if (id) rows++; filledCache.set(link, rows); }
  return rows;
}

function* sampleOf(rows: readonly string[][]): Iterable<string[]> {
  const step = Math.max(1, Math.floor(rows.length / SAMPLE));
  for (let at = 0; at < rows.length; at += step) yield rows[at];
}

/** What two times of one row must typically be apart to be two things that happened. */
const SOME_TIME = 5 * 60_000;

function sourceOf(table: ParsedTable): Source {
  const sample = [...sampleOf(table.rows)], noun = tableNoun(table.name);
  const { dates: found, dayFirst } = tableDates(table.names, sample);
  const dated = new Set(found.map((date) => date.name));
  let dates = found.filter((date) => date.step).map((date) => date.name);
  const kindsOf = (name: string) => new Set(sample.map((row) => (row[table.names.indexOf(name)] ?? "").trim()).filter(Boolean)).size;
  const named = stepColumn(table.names), coded = named === undefined ? table.names.find((name) => sapStepWords(name) && kindsOf(name) > 1) : undefined;
  const became = named === undefined && coded === undefined && nameWords(noun).some((word) => HISTORY.test(word)) ? BECAME.flatMap((said) => table.names.filter((name) => said.test(plain(name)) && kindsOf(name) > 1))[0] : undefined, column = named ?? coded ?? became;
  const kinds = column === undefined ? 0 : kindsOf(column);
  // "changed_at" of an order says when its row was last touched; of a status history it is when each status came.
  if (!dates.length && found.length === 1 && kinds > 1) dates = [found[0].name];
  const activity = dates.length > 0 && kinds > 1 && kinds <= Math.max(2, sample.length * 0.5) ? column : undefined;
  const roles = guessCsvRoles(table.names, sample.slice(0, 200));
  if (activity && dates.length > 1) dates = [roles.timestampColumn && dates.includes(roles.timestampColumn) ? roles.timestampColumn : dates[0]];
  // The day a row was written down says again when the thing itself happened ("order_date" beside "created_at").
  if (dates.length > 1) {
    const day = (row: readonly string[], name: string) => (row[table.names.indexOf(name)] ?? "").trim().slice(0, 10);
    // Round LM-C224: an order paid some two hours after it was created was paid the same day, too: with both times told, and
    // the other date another thing than the row itself, they are two steps ("Order created" was missing).
    const laterThatDay = (name: string, other: string): boolean => {
      if (tableStepName(other, noun) === noun) return false;
      const gaps = sample.flatMap((row) => {
        const [from, to] = [name, other].map((column) => (row[table.names.indexOf(column)] ?? "").trim());
        if (!/\d:\d\d/.test(from) || !/\d:\d\d/.test(to)) return [];
        const gap = Math.abs(changeTime(dashedDate(to) ?? to, dayFirst) - changeTime(dashedDate(from) ?? from, dayFirst));
        return Number.isFinite(gap) ? [gap] : [];
      }).sort((a, b) => a - b);
      return gaps.length >= 0.5 * sample.length && gaps[gaps.length >> 1] >= SOME_TIME;
    };
    for (const name of [...dates]) {
      const word = nameWords(name).filter((part) => !DATE_WORD.test(part));
      if (dates.length < 2 || word.length !== 1 || !WRITTEN[word[0]]) continue;
      if (dates.some((other) => other !== name && !laterThatDay(name, other) && sample.filter((row) => day(row, name) && day(row, name) === day(row, other)).length >= 0.9 * sample.length)) dates = dates.filter((other) => other !== name);
    }
  }
  const split = splitDateTimeColumns(table.names, sample.slice(0, 200)), clocks = new Map<string, string>();
  if (split && split.date !== split.time) clocks.set(split.date, split.time);
  if (split?.start && split.start.date !== split.start.time) clocks.set(split.start.date, split.start.time);
  // With no other text in a table its people were taken for its steps ("clerk" of the orders).
  const texts = (name: string) => { const values = sample.map((row) => (row[table.names.indexOf(name)] ?? "").trim()).filter(Boolean); return new Set(values).size > 1 && values.filter((value) => NUMBER.test(value)).length < 0.5 * values.length; };
  const people = roles.resourceColumn ?? table.names.find((name) => name !== activity && !dated.has(name) && personNamed(name) && texts(name)), resource = people && !dates.includes(people) ? people : undefined;
  const times = dates.length ? sample.map((row) => changeTime(dashedDate(row[table.names.indexOf(dates[0])] ?? "") ?? row[table.names.indexOf(dates[0])] ?? "", dayFirst)).filter(Number.isFinite).sort((a, b) => a - b) : [];
  return { table, noun, start: times[times.length >> 1] ?? Infinity, master: noun === "Item" || MASTER.test(nameWords(noun).pop() ?? ""), dates, dayFirst, clocks, dated, keys: keyColumns(table).filter((key) => !dated.has(table.names[key.index])), ...(activity ? { activity } : {}), ...(activity && activity === coded ? { words: sapStepWords(activity) } : {}), ...(resource ? { resource } : {}) };
}

/** The column of a table's steps, by its name. */
const stepColumn = (names: readonly string[]): string | undefined => ["activity", "concept:name"].find((name) => names.includes(name)) ?? suggestCsvColumns(names).activityColumn;
/** SAP names the order a delivery or an invoice came from "VBELV", "VGBEL" or "AUBEL", where the order has "VBELN". */
const namesKey = (column: string, key: string, table: string) => namesTheKey(column, key, table) || /^vbeln$/i.test(key.trim()) && /^(vbelv|vgbel|aubel)$/i.test(column.trim());

/** The column of `table` whose values are ids of `ids`, named for it (or, for ids that are not plain numbers, whatever its name). */
function linkColumn({ table, dated }: Source, ids: { has(id: string): boolean; size: number }, named: (column: string) => boolean, numeric: boolean, least = LINKED): number {
  let best = -1, most = 0;
  table.names.forEach((name, index) => {
    if (!name.trim() || dated.has(name)) return;
    // Every table can have an "id" of its own.
    const byName = !ID_ONLY.test(plain(name)) && named(name);
    if (!byName && numeric) return;
    let filled = 0, hits = 0;
    const distinct = new Set<string>();
    for (const row of sampleOf(table.rows)) {
      const id = idText(row[index]);
      if (!id) continue;
      filled++;
      if (ids.has(id)) { hits++; if (distinct.size < 5) distinct.add(id); }
    }
    if (!filled || hits < (byName ? least : 0.8) * filled || !byName && distinct.size < 5) return;
    const score = (byName ? 2 : 0) + hits / filled;
    if (score > most) { most = score; best = index; }
  });
  return best;
}

const numberCache = new WeakMap<ReadonlyMap<string, number>, boolean>();
/** Whether a key's ids are all plain numbers, which match those of other tables by chance. */
function allNumbers(ids: ReadonlyMap<string, number>): boolean {
  let all = numberCache.get(ids);
  if (all === undefined) { all = true; for (const id of ids.keys()) if (id && !NUMBER.test(id)) { all = false; break; } numberCache.set(ids, all); }
  return all;
}

/** Each table's cases when the cases are the ids of `root` (a table's key, or a column several tables share). */
function* linksFor(sources: readonly Source[], root: { table: number; key: number } | { column: string }): Slices<Array<Link | null>> {
  const links: Array<Link | null> = sources.map(() => null);
  let ids: { has(id: string): boolean; size: number }, named: (column: string) => boolean, numeric = true;
  if ("column" in root) {
    const holding = sources.map(({ table }) => {
      const index = table.names.findIndex((name) => plain(name) === plain(root.column));
      return new Set(index < 0 ? [] : columnIds(table, index).filter(Boolean));
    });
    const shared = new Map<string, number>();
    for (const held of holding) for (const id of held) shared.set(id, (shared.get(id) ?? 0) + 1);
    // One name for each table's own numbers (SAP's VBELN of orders, of deliveries and of invoices) is no id they share.
    const joins = holding.filter((held) => held.size > 0 && [...held].filter((id) => shared.get(id)! > 1).length >= 0.3 * held.size);
    ids = new Set(joins.flatMap((held) => [...held])); named = (column) => plain(column) === plain(root.column);
  } else {
    const { table, keys } = sources[root.table], key = keys.find((column) => column.index === root.key)!;
    ids = key.ids; numeric = allNumbers(key.ids);
    named = (column) => namesKey(column, table.names[root.key], table.name);
    links[root.table] = { cases: columnIds(table, root.key), column: table.names[root.key], reverse: false };
  }
  yield;
  for (const [at, source] of sources.entries()) {
    if (links[at] || source.master) continue;
    const { table } = source, index = linkColumn(source, ids, named, numeric);
    if (index >= 0) links[at] = { cases: columnIds(table, index).map((id) => ids.has(id) ? id : ""), column: table.names[index], reverse: false };
    yield;
  }
  const through = (at: number, reverse: boolean): boolean => {
    const { table } = sources[at];
    for (let other = 0; other < sources.length; other++) {
      const link = links[other];
      if (!link || other === at) continue;
      const known = sources[other].table;
      // A payment names its invoice, whose order is known; or (`reverse`) the order names its invoice.
      for (const key of sources[reverse ? at : other].keys) {
        const to = reverse ? table : known;
        const index = linkColumn(sources[reverse ? other : at], key.ids, (column) => namesKey(column, to.names[key.index], to.name), allNumbers(key.ids),
          // A purchase order's history names its goods receipts beside its invoices: a part of its rows leads to them.
          reverse ? 0.05 : LINKED);
        if (index < 0) continue;
        if (!reverse) {
          links[at] = { cases: columnIds(table, index).map((id) => { const row = key.ids.get(id); return row === undefined ? "" : link.cases[row]; }), column: table.names[index], via: other, reverse };
          return true;
        }
        const caseOf = new Map<string, string>();
        let several = 0;
        columnIds(known, index).forEach((id, row) => {
          const own = link.cases[row];
          if (!id || !own) return;
          const before = caseOf.get(id);
          if (before === undefined) caseOf.set(id, own); else if (before !== own && before !== "") { caseOf.set(id, ""); several++; }
        });
        if (!caseOf.size || several > 0.05 * caseOf.size) continue;
        const cases = columnIds(table, key.index).map((id) => caseOf.get(id) ?? "");
        if (cases.filter(Boolean).length < LINKED * cases.length) continue;
        links[at] = { cases, column: known.names[index], via: other, reverse };
        return true;
      }
    }
    return false;
  };
  for (let progress = true; progress;) {
    progress = false;
    for (const reverse of [false, true]) if (!progress) for (const [at, source] of sources.entries()) if (!links[at] && !source.master) { if (through(at, reverse)) progress = true; yield; }
  }
  return links;
}

const gives = (source: Source) => source.dates.length > 0 && !source.master;

/** The cases most of the tables lead to, and how each does; null when no two tables with dates share any. */
function* bestLinks(sources: readonly Source[]) {
  const roots: Array<{ table: number; key: number } | { column: string }> = [];
  // An order that names its one invoice has that number once a row, too: it is the invoice's.
  const borrowed = (at: number, key: KeyColumn) => key !== sources[at].keys[0] && sources.some(({ table, keys }, other) => other !== at && keys.length > 0
    && namesKey(sources[at].table.names[key.index], table.names[keys[0].index], table.name));
  // A row of an event table is one event: its number names no case (an entry in a purchase order's history).
  sources.forEach(({ keys, activity }, at) => { if (!activity) for (const key of keys) if (!borrowed(at, key) && (key === keys[0] || ID_LIKE.test(plain(sources[at].table.names[key.index])))) roots.push({ table: at, key: key.index }); });
  const shared = new Map<string, { name: string; tables: number }>();
  for (const { table, dated } of sources) for (const name of new Set(table.names)) {
    const key = plain(name);
    if (!ID_LIKE.test(key) || ID_ONLY.test(key) || dated.has(name) || MASTER.test(singular(key.replace(ID_LIKE, "")))) continue;
    const found = shared.get(key);
    if (found) found.tables++; else shared.set(key, { name, tables: 1 });
  }
  // A table with a row for each of them says more of the cases than the column does.
  const keyed = (name: string) => sources.some(({ table, keys }) => keys.length > 0 && plain(table.names[keys[0].index]) === plain(name));
  for (const { name, tables } of shared.values()) if (tables > 1 && !keyed(name)) roots.push({ column: name });
  type Found = { root: typeof roots[number]; own: number; links: Array<Link | null>; tables: Set<number>; through: number; cases: number };
  // A table that only leads to the cases' own (an account and its orders) holds something larger than a case: having it
  // too makes no better cases.
  const more = (a: Found, b: Found) => [...a.tables].filter((at) => at !== a.own && !b.tables.has(at)).length;
  const beats = (a: Found, b: Found) => {
    const master = (found: Found) => Number(found.own >= 0 && sources[found.own].master);
    // Cases that hold more of the rows: an order not invoiced yet is lost where the cases are the invoices.
    const held = (found: Found, other: Found) => [...found.tables].reduce((sum, at) => other.tables.has(at) ? sum + linkedRows(found.links[at]!) : sum, 0);
    const rows = held(a, b) - held(b, a);
    return master(b) - master(a) || more(a, b) - more(b, a) || (Math.abs(rows) > 0.01 * held(a, b) ? rows : 0)
      || (Math.max(a.cases, b.cases) > 1.2 * Math.min(a.cases, b.cases) ? a.cases - b.cases : 0)
      // As many orders as invoices: the cases are what came first.
      || (a.own >= 0 && b.own >= 0 && sources[a.own].start !== sources[b.own].start ? sources[b.own].start - sources[a.own].start : 0) || b.through - a.through || Number(a.own >= 0) - Number(b.own >= 0) || a.cases - b.cases;
  };
  let best: Found | null = null;
  for (const root of roots) {
    const links = yield* linksFor(sources, root), tables = new Set(links.flatMap((link, at) => link && gives(sources[at]) ? [at] : []));
    if (tables.size < 2) continue;
    const found: Found = { root, own: "table" in root ? root.table : -1, links, tables, through: links.reduce((sum, link) => sum + (link?.via === undefined ? 0 : link.reverse ? 2 : 1), 0), cases: new Set([...tables].flatMap((at) => links[at]!.cases)).size };
    if (!best || beats(found, best) > 0) best = found;
  }
  return best;
}

/** Whether a table is an event log already: a column of steps by its name, and a case that comes back. */
export function isEventTable(names: readonly string[], rows: readonly string[][]): boolean {
  if (stepColumn(names) === undefined) return false;
  const column = guessCsvRoles(names, rows.slice(0, 200)).caseColumn, index = column ? names.indexOf(column) : -1;
  const values = index < 0 ? [] : rows.map((row) => row[index] ?? "").filter(Boolean);
  return new Set(values).size < values.length;
}

/** How many times the cases of the table that describes them an event table's own must be. */
const MORE_CASES = 3;
/** The cases an event table has of its own (its case, step and time are told, each case comes back), beside the column that leads elsewhere; else none. */
function ownCases(table: ParsedTable, link: string): number {
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(table.names, table.rows.slice(0, 200));
  if (!caseColumn || !activityColumn || !timestampColumn || caseColumn === link) return 0;
  const at = table.names.indexOf(caseColumn), step = table.names.indexOf(activityColumn), ids = new Set<string>(), steps = new Set<string>();
  for (const row of table.rows) { if (row[at]) ids.add(row[at]); if (row[step]) steps.add(row[step]); }
  return steps.size > 1 && steps.size * MORE_CASES < ids.size && ids.size * 2 <= table.rows.length ? ids.size : 0;
}

const freeName = (taken: ReadonlySet<string>, candidates: readonly string[]) => candidates.find((name) => !taken.has(plain(name))) ?? `${candidates[0]} (log)`;
// "+01:00", "+0100", or PostgreSQL's "08:00:00+01".
const OFFSET = /(?:z|[+-]\d{2}:?\d{2}|(?:\d{2}:){2}\d{2}(?:\.\d+)?([+-]\d{2}))$/i;
const offsetMinutes = (text: string): number | null => {
  const found = /\d{2}:\d{2}/.test(text) ? OFFSET.exec(text) : null, zone = found?.[1] ?? found?.[0];
  if (!zone) return null;
  if (/^z$/i.test(zone)) return 0;
  const digits = zone.replace(":", "");
  return (digits[0] === "-" ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5)));
};
const two = (value: number) => String(value).padStart(2, "0");
const DAY = 86_400_000;

/**
 * The tables as one log: a row for every date of every table, with its case; the columns of the cases' own table on
 * each of the case's rows, those of another table on its own steps. Null when they do not hold the steps of one case.
 */
export const stepTablesLog = (tables: readonly ParsedTable[]): StepTablesLog | null => wholly(stepTablesSlices(tables));

/** Round LM-C75: the same, pausing for the page: a million rows held it for some 7 s, without a way to stop. */
function* stepTablesSlices(tables: readonly ParsedTable[]): Slices<StepTablesLog | null> {
  if (tables.length < 2 || tables.some((table) => table.records) || tables.reduce((sum, table) => sum + table.rows.length, 0) > STEP_TABLE_ROWS) return null;
  // Two event logs of the same cases (raw and cleaned), or two parts of one with other headers, are not one step each.
  if (tables.filter((table) => stepColumn(table.names) !== undefined).length > 1) return null;
  tables = wholeNumbers(tables);
  const sources: Source[] = [];
  for (const table of tables) { sources.push(sourceOf(table)); yield; }
  // Round LM-C83: a table named "event" with a status, whose "event_history" tells each status it had: its rows are the
  // cases, and its own status is only the one they have now. Each row was taken for a step, and who reported it for the case.
  for (const [at, source] of sources.entries()) {
    const key = source.activity ? source.keys[0] : undefined;
    if (!key || !sources.some((other, index) => index !== at && other.activity && other.table.rows.length > source.table.rows.length
      && linkColumn(other, key.ids, (column) => namesKey(column, source.table.names[key.index], source.table.name), allNumbers(key.ids)) >= 0)) continue;
    delete source.activity;
    delete source.words;
    source.dates = [];
  }
  if (sources.filter(gives).length < 2) return null;
  const best = yield* bestLinks(sources);
  if (!best) return null;
  const { root, links } = best, own = "table" in root ? root.table : -1;
  // Round LM-C223: scans of parcels ("Sendung", "Vorgang", "Zeit", "Depot") beside a list of depots with the day each
  // opened: the depots describe the scans. Their 40 numbers were taken for the cases, of 8 years each.
  if (own >= 0 && sources.some((_, at) => at !== own && links[at] && ownCases(sources[at].table, links[at]!.column) > MORE_CASES * sources[own].table.rows.length)) return null;
  const used = sources.map((source, at) => links[at] !== null && gives(source));

  // The steps' names, told apart by their table where two are alike.
  const stepsOf = sources.map((source) => source.activity ? [] : source.dates.map((date) => tableStepName(date, source.noun)));
  const alike = new Map<string, number>();
  // The steps an event table names are steps, too ("Invoice receipt" of a purchase order's history).
  sources.forEach(({ activity, table, words }, at) => { if (used[at] && activity) for (const code of new Set([...sampleOf(table.rows)].map((row) => (row[table.names.indexOf(activity)] ?? "").trim()))) alike.set(words?.(code) ?? code, 1); });
  stepsOf.forEach((steps, at) => { if (used[at]) for (const step of steps) alike.set(step, (alike.get(step) ?? 0) + 1); });
  stepsOf.forEach((steps, at) => {
    const { noun, table, dates } = sources[at], own = [...steps];
    steps.forEach((step, index) => {
      if (own.filter((other) => other === step).length > 1) steps[index] = `${step} (${sapDateName(dates[index]) ?? dates[index].trim()})`;
      else if (alike.get(step)! > 1) steps[index] = step === noun ? `${step} (${table.name.replace(/\.[a-z]+$/i, "")})` : `${noun}: ${step}`;
    });
  });

  // The columns: the case, step, time, who; the cases' own table; then each other table's.
  const linkName = (at: number) => links[at]!.column;
  const rootName = own >= 0 ? sources[own].table.names[(root as { key: number }).key] : (root as { column: string }).column;
  const caseName = ID_ONLY.test(plain(rootName)) ? links.map((link, at) => link && at !== own && link.via === undefined ? linkName(at) : "").find((name) => name && !ID_ONLY.test(plain(name))) ?? `${sources[own].noun} ID` : rootName;
  const allNames = new Set(sources.flatMap(({ table }) => table.names.map(plain)));
  allNames.delete(plain(caseName));
  const activityName = freeName(allNames, ["Activity", "Step", "Process step"]), timeName = freeName(allNames, ["Timestamp", "Step time", "Time of step"]);
  const people = sources.map((source, at) => !used[at] ? [] : source.activity ? [null] : stepByColumns(source.table.names, [...sampleOf(source.table.rows)].slice(0, 200), source.dates));
  const anyone = sources.some((source, at) => used[at] && (source.resource || people[at].some(Boolean)));
  const resourceName = freeName(new Set([...allNames].filter((name) => !sources.some((source) => plain(source.resource ?? "") === name))), ["Resource", "Done by", "Step by"]);
  const names = [caseName, activityName, timeName, ...(anyone ? [resourceName] : [])];
  const fixed = names.length, taken = new Set(names.map(plain));
  /** Per table, the columns kept: their index in the table and in the log. */
  const kept: Array<Array<[number, number]>> = sources.map(() => []);
  const caseRow = new Map<string, number>();
  if (own >= 0) links[own]!.cases.forEach((id, row) => { if (id) caseRow.set(id, row); });
  const order = [...sources.keys()].filter((at) => links[at] && (used[at] || at === own)).sort((a, b) => Number(b === own) - Number(a === own));
  for (const at of order) {
    const { table, dates, activity, resource, noun, clocks } = sources[at];
    const by = new Set(people[at].filter((name): name is string => !!name));
    table.names.forEach((raw, index) => {
      const name = raw.trim();
      if (!name || dates.includes(raw) || raw === activity || raw === resource || by.has(raw) || dates.some((date) => clocks.get(date) === raw)) return;
      if (at === own ? index === (root as { key: number }).key : !links[at]!.reverse && raw === linkName(at)) return;
      if (at !== own && own >= 0) {
        // The order's customer, written on its invoice again.
        const same = sources[own].table.names.findIndex((other) => plain(other) === plain(name));
        if (same >= 0 && [...sampleOf(table.rows.map((_, row) => [String(row)]))].every(([row]) => {
          const holder = caseRow.get(links[at]!.cases[Number(row)]);
          return holder === undefined || idText(table.rows[Number(row)][index]) === idText(sources[own].table.rows[holder][same]);
        })) return;
      }
      if (!table.rows.some((row) => (row[index] ?? "").trim())) return;
      let shown = ID_ONLY.test(plain(name)) || at !== own && GENERIC.test(plain(name)) || taken.has(plain(name)) ? `${noun} ${name.replace(/^_+/, "")}` : name;
      for (let n = 2; taken.has(plain(shown)); n++) shown = `${noun} ${name} ${n}`;
      taken.add(plain(shown));
      kept[at].push([index, names.push(shown) - 1]);
    });
  }

  // Every date as an event; its time as the table wrote it, on one clock.
  interface Event { id: string; at: number; row: number; step: string; time: number; day: boolean; who: string; rank: number }
  const events: Event[] = [], info: StepTablesInfo = { caseColumn: caseName, ...(own >= 0 ? { caseTable: sources[own].table.name } : {}), tables: [], skipped: [], dayPlaced: 0, unread: 0 };
  const offsets = new Set<number>();
  sources.forEach(({ table, dates }, at) => { if (used[at]) for (const date of dates) { const index = table.names.indexOf(date); for (const row of sampleOf(table.rows)) { const offset = offsetMinutes((row[index] ?? "").trim()); if (offset !== null) offsets.add(offset); } } });
  // One place's times (summer and winter an hour apart) stay as written; those of several are read as one moment each.
  const wall = !offsets.size || Math.max(...offsets) - Math.min(...offsets) <= 60;
  for (const [at, source] of sources.entries()) {
    if (!used[at]) continue;
    const { table, dates, activity, resource, dayFirst } = source, link = links[at]!, activityAt = activity ? table.names.indexOf(activity) : -1, words = source.words ?? ((code: string) => code.trim());
    const steps = new Set<string>();
    // A table without a row per id holds lines (a delivery's articles): one step a case and time.
    const lines = source.keys.length === 0, seen = new Set<string>();
    for (const [place, date] of dates.entries()) {
      const index = table.names.indexOf(date), clock = source.clocks.get(date), clockAt = clock ? table.names.indexOf(clock) : -1, who = people[at][place] ?? resource, whoAt = who ? table.names.indexOf(who) : -1;
      // A workbook writes a day as its midnight.
      const days = clockAt < 0 && table.rows.every((row) => { const text = (row[index] ?? "").trim(); return !text || !/\d:\d\d/.test(text) || /[ T]0?0:00(:00(\.0+)?)?$/.test(text); });
      const take = (row: readonly string[], rowAt: number) => {
        const id = link.cases[rowAt], raw = (row[index] ?? "").trim();
        if (!id || !raw || isFillerDate(raw, dayFirst)) return;
        const own = dashedDate(raw) ?? raw, text = clockAt >= 0 ? joinedDayClock(own.replace(/[ T]0?0:00(:00)?$/, ""), (row[clockAt] ?? "").trim()) : own, offset = offsetMinutes(text);
        const time = changeTime(text, dayFirst) + (wall && offset ? offset * 60_000 : 0);
        if (!Number.isFinite(time)) { info.unread++; return; }
        const step = activityAt >= 0 ? words(row[activityAt] ?? "") || source.noun : stepsOf[at][place];
        if (lines) { const key = `${id}\u0000${step}\u0000${time}`; if (seen.has(key)) return; seen.add(key); }
        steps.add(step);
        events.push({ id, at, row: rowAt, step, time, day: days || !/\d:\d\d/.test(text), who: whoAt >= 0 ? (row[whoAt] ?? "").trim() : "", rank: 0 });
      };
      yield* inChunks(table.rows.length, (from, to) => { for (let row = from; row < to; row++) take(table.rows[row], row); });
    }
    info.tables.push({ name: table.name, rows: table.rows.length, steps: activity ? [...steps].slice(0, 20) : stepsOf[at].filter((step) => steps.has(step)), column: link.column, ...(link.via !== undefined ? { via: sources[link.via].table.name } : {}), unlinked: link.cases.length - linkedRows(link) });
  }
  if (!events.length) return null;
  sources.forEach((source, at) => { if (!used[at] && !links.some((link, other) => used[other] && link?.via === at)) info.skipped.push({ name: source.table.name, reason: links[at] ? "has no date of a step" : source.master ? "holds no steps" : "names none of the cases" }); });

  // Steps of one day are told apart by where they mostly stand: the order before its delivery.
  const byCase = new Map<string, Event[]>();
  yield* inChunks(events.length, (from, to) => { for (let at = from; at < to; at++) { const event = events[at], list = byCase.get(event.id); if (list) list.push(event); else byCase.set(event.id, [event]); } });
  const ranks = stepRanks(byCase.values());
  yield;
  for (const event of events) event.rank = ranks.get(event.step)!;
  const firstRank = (table: StepTable) => Math.min(...table.steps.map((step) => ranks.get(step) ?? Infinity));
  info.tables.sort((a, b) => firstRank(a) - firstRank(b));
  const rows: string[][] = [];
  const dayOnly = events.every((event) => event.day);
  const written = (event: Event) => {
    const date = new Date(event.time), day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
    if (dayOnly) return day;
    const ms = date.getUTCMilliseconds();
    return `${day} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}${ms ? `.${String(ms).padStart(3, "0")}` : ""}${wall ? "" : "+00:00"}`;
  };
  let cases = 0;
  for (const [id, list] of byCase) {
    if (++cases % 128 === 0) yield;
    if (!dayOnly) for (const event of list) {
      if (!event.day) continue;
      let after = -1;
      for (const other of list) if (!other.day && other.rank < event.rank && Math.floor(other.time / DAY) === Math.floor(event.time / DAY) && other.time > after) after = other.time;
      // Round LM-C91: the first of its day stands at the next one that day, not at midnight, hours before it.
      if (after < 0) for (const other of list) if (!other.day && Math.floor(other.time / DAY) === Math.floor(event.time / DAY) && (after < 0 || other.time < after)) after = other.time;
      if (after >= 0) { event.time = after; info.dayPlaced++; }
    }
    list.sort((a, b) => a.time - b.time || a.rank - b.rank || a.row - b.row);
    for (const event of list) {
      const out = new Array<string>(names.length).fill("");
      out[0] = id; out[1] = event.step; out[2] = written(event);
      if (fixed > 3) out[3] = event.who;
      const holder = caseRow.get(id);
      if (holder !== undefined) for (const [from, to] of kept[own]) out[to] = sources[own].table.rows[holder][from] ?? "";
      if (event.at !== own) for (const [from, to] of kept[event.at]) out[to] = sources[event.at].table.rows[event.row][from] ?? "";
      rows.push(out);
    }
  }
  return { names, rows, info };
}

/** Where each step mostly stands in its cases: by days that differ, the share of the cases' other steps before it. */
function stepRanks(cases: Iterable<ReadonlyArray<{ step: string; time: number }>>): Map<string, number> {
  const before = new Map<string, number>(), all = new Map<string, number>();
  let read = 0;
  for (const list of cases) {
    if (read++ > 20_000) { for (const { step } of list) if (!all.has(step)) { all.set(step, 0); before.set(step, 0); } continue; }
    const first = new Map<string, number>();
    for (const { step, time } of list) { const known = first.get(step); if (known === undefined || time < known) first.set(step, time); }
    for (const [step, time] of first) {
      let earlier = before.get(step) ?? 0, others = all.get(step) ?? 0;
      for (const [other, at] of first) if (other !== step && Math.floor(at / DAY) !== Math.floor(time / DAY)) { others++; if (at < time) earlier++; }
      before.set(step, earlier); all.set(step, others);
    }
  }
  const order = [...all.keys()];
  return new Map(order.map((step, at) => [step, (all.get(step)! ? before.get(step)! / all.get(step)! : 0.5) * order.length * 2 + at / (order.length + 1)]));
}

const GENERIC = /^(name|title|description|type|status|state|category|group|class|bezeichnung|typ|art)$/;
const cell = (value: string) => /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;

/** The log as a CSV file's parts, with the columns of the other tables its rows name (the orders' customers), and what was read. */
export const stepTablesCsv = (tables: readonly ParsedTable[]): StepTablesCsv | null => wholly(stepTablesCsvSlices(tables));
export interface StepTablesCsv { parts: string[]; rows: number; own: number; info: StepTablesInfo; lookups?: LookupInfo }
export function* stepTablesCsvSlices(tables: readonly ParsedTable[]): Slices<StepTablesCsv | null> {
  const called = withNamesOfPeople(tables);
  tables = called.tables;
  const log = yield* stepTablesSlices(tables);
  if (!log) return null;
  let { names, rows } = log;
  const { info } = log, own = names.length;
  // The case column is told by its name when the file opens: under a name that does not say so, by one that does.
  if (guessCsvRoles(names, rows.slice(0, 200)).caseColumn !== names[0] && !names.some((name) => plain(name) === "caseid")) { info.caseAs = "Case ID"; names = [info.caseAs, ...names.slice(1)]; }
  // A customer's "name" or "status" says whose it is.
  const rest = tables.filter((table) => info.skipped.some((other) => other.name === table.name))
    .map((table) => called.named.some(({ list }) => list === table.name) ? saidOfPeople(table) : table)
    .map((table) => ({ ...table, names: table.names.map((name) => GENERIC.test(plain(name)) ? `${tableNoun(table.name)} ${name.trim().toLowerCase()}` : name) }));
  const plan = rest.length ? planLookups(names, rows.slice(0, 5000), rest, "the log") : null;
  let lookups: LookupInfo | undefined;
  if (plan?.steps.length) {
    const matched = plan.steps.map(() => 0);
    const joined: string[][] = [], own = rows;
    yield* inChunks(own.length, (from, to) => { for (const row of joinedRows(plan, own.slice(from, to), matched)) joined.push(row); });
    rows = joined;
    lookups = lookupInfo(plan, "the log", rows.length, matched);
    lookups.skipped = [];
    names = [...names, ...lookupNames(plan)];
    info.skipped = info.skipped.filter((other) => !plan.steps.some((step) => step.table.name === other.name || step.table.through?.includes(other.name)));
  }
  if (called.named.length) { info.named = called.named; info.skipped = info.skipped.filter((other) => !called.named.some(({ list }) => list === other.name)); }
  const parts = [names.map(cell).join(",") + "\n"];
  for (let from = 0; from < rows.length; from += 5_000) { parts.push(rows.slice(from, from + 5_000).map((row) => row.map(cell).join(",")).join("\n") + "\n"); yield; }
  return { parts, rows: rows.length, own, info, ...(lookups ? { lookups } : {}) };
}

const count = (value: number) => value.toLocaleString("en-US");
const listed = (items: readonly string[]) => items.length > 5 ? `${items.slice(0, 4).join(", ")} and ${items.length - 4} more` : items.join(", ").replace(/, ([^,]*)$/, " and $1");

/** The Event log's note: which table gave which steps, and by which columns they were put together. */
export function stepTablesText(info: StepTablesInfo): string {
  const parts = info.tables.map((table) => `${listed(table.steps.map((step) => `“${step}”`))} from ${table.name} (${count(table.rows)} row${table.rows === 1 ? "" : "s"}${table.via ? `, by “${table.column}” through ${table.via}` : ""})`);
  const unlinked = info.tables.filter((table) => table.unlinked > 0).map((table) => `${count(table.unlinked)} row${table.unlinked === 1 ? "" : "s"} of ${table.name}`);
  return `This log was put together from ${info.tables.length} tables, every date in them a step of its “${info.caseColumn}”${info.caseAs ? ` (the column “${info.caseAs}”)` : ""}: ${parts.join("; ")}.`
    + (unlinked.length ? ` Left out, for naming no known “${info.caseColumn}”: ${listed(unlinked)}.` : "")
    + (info.unread ? ` ${count(info.unread)} date${info.unread === 1 ? "" : "s"} could not be read and made no step.` : "")
    + (info.dayPlaced ? ` ${count(info.dayPlaced)} date${info.dayPlaced === 1 ? "" : "s"} without a time of day stand${info.dayPlaced === 1 ? "s" : ""} beside the other steps of that day.` : "")
    + (info.named ?? []).map(({ list, columns }) => ` The numbers in ${listed(columns.map((name) => `“${name}”`))} are read as the names in ${list}.`).join("")
    + (info.skipped.length ? ` Not used: ${info.skipped.map((table) => `${table.name} (${table.reason})`).join(", ")}.` : "");
}
