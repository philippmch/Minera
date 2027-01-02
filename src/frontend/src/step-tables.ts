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
import { changeLogColumns, changeTime } from "./csv-activity-join";
import { guessCsvRoles, personNamed, surelyStep } from "./csv-column-guess";
import { joinedDayClock, splitDateTimeColumns } from "./csv-date-time";
import { dashedDate, gluedDate, isFillerDate, stepByColumns, stepNameOf, tableDates } from "./csv-milestones";
import { namesNoDay, saysMore, wordsColumn } from "./date-words";
import { DATE_WORD, nameWords, PREFIX_WORD } from "./csv-step-pairs";
import { idText, joinedRows, keyColumns, lookupInfo, lookupNames, namesTheKey, planLookups, type KeyColumn, type LookupInfo, type ParsedTable } from "./lookup-join";
import { listsCodes, MOST_SAID, withNamesOfCodes } from "./code-lists";
import { saidOfPeople, whoseName, withNamesOfPeople, type NamedPeople } from "./people-tables";
import { calledTables } from "./table-calls";
import { inChunks, wholly, type Slices } from "./slices";
import { sapChange, sapDate, sapDateName, sapDocument, sapStepWords } from "./sap-codes";

/** Rows of a table read to tell its dates and columns. */
const SAMPLE = 1000;
/** Tables read whole at most, all together. */
export const STEP_TABLE_ROWS = 1_000_000;
/** The share of a table's rows that must name a case (or a row of the table leading to it). */
const LINKED = 0.5;

/** Tables of how something ended. */
const ENDED_AS = /^(outcome|result|decision|disposition|resolution|verdict)$/;
/** A table that names people, places or goods: its dates (a customer since 2019) are no steps of an order. */
const MASTER = /^(customer|client|kunde|debitor|kreditor|supplier|vendor|lieferant|product|material|article|artikel|sku|user|employee|mitarbeiter|staff|person|people|contact|department|abteilung|team|plant|werk|location|store|warehouse|lager|country|region|city|category|calendar|currency|price|address|partner|company)$/;
/** Words of a file's name that do not say what its rows are. */
const FILE_WORD = /^(details?|export|exports|extract|dataset|table|tables|tabelle|data|daten|list|liste|report|full|final|new|copy|raw|dump|dbo|public|tbl|dim|fact|csv|json|api|response|result|results|\d+)$/;
/** Dates of a row being written down: the step is the table's ("Invoice created"). */
const WRITTEN: Readonly<Record<string, string>> = {
  created: "created", creation: "created", create: "created", entered: "entered", entry: "entered", recorded: "recorded", registered: "registered", registration: "registered",
  posted: "posted", posting: "posted", booked: "booked", booking: "booked", issued: "issued", issue: "issued", erstellt: "erstellt", angelegt: "angelegt", gebucht: "gebucht", document: "", doc: "", beleg: "", belegdatum: "",
};
const OPENED: Readonly<Record<string, string>> = { open: "opened", opening: "opened", close: "closed", closing: "closed", closure: "closed" };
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
  /** Round LM-C225: dates that another table's step says at the same moment ("admittime" and the first transfer, "admit"). */
  twice?: Array<{ step: string; table: string; as: string; of: string }>;
  /** Round LM-C224: columns that hold names in place of numbers, and the lists of people these are from. */
  named?: NamedPeople[];
  /** Round LM-C296: date columns with words in place of some dates, those words, and the column they are kept in. */
  worded?: Array<{ column: string; words: string[]; as: string }>;
}

export interface StepTablesLog {
  names: string[];
  rows: string[][];
  info: StepTablesInfo;
}

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const singular = (word: string) => /ungen$/i.test(word) ? word.slice(0, -2) : /^auftr(ae|ä)ge$/i.test(word) ? "Auftrag" : word.replace(/ies$/i, "y").replace(/(ss|tus|x|ch|sh)es$/i, "$1").replace(/([^sui])s$/i, "$1");
const ID_ONLY = /^(id|key|nr|no|num|number|code|ref|nummer|uuid|guid)$/;
const ID_LIKE = /(id|key|nr|no|num|number|nummer|ref|code|belnr|vbeln|ebeln|aufnr)$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** What a row of the table is: "sales_orders_2024.csv" -> "Sales order", "Deliveries" -> "Delivery". */
export function tableNoun(name: string): string {
  const file = name.replace(/\.(csv|tsv|txt|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|json|jsonl|ndjson)(\.gz)?/gi, "").replace(/^.*[/\\.]/, "");
  const sap = sapDocument(file);
  if (sap) return sap;
  // Round LM-C226: "PdM_failures": the last letter of a short name is no word.
  const words = file.replace(/([a-z])([A-Z])(?![^A-Za-z\d]|$)/g, "$1 $2").split(/[\s_\-.()]+/).filter((word) => word && !FILE_WORD.test(plain(word)));
  if (!words.length) return file || name;
  const last = words.length - 1;
  const text = words.map((word, at) => at === last ? singular(word) : word).map((word) => /^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The step a date column of a table stands for: "Invoice" for invoice_date, "Invoice created" for created_at, "Order approved" for approved_at. */
export function tableStepName(column: string, noun: string): string {
  const sap = sapDate(column, noun);
  if (sap !== undefined) return sap ? `${noun} ${sap}` : noun;
  // When someone came to a ward and left it.
  if (/^(in|out)time$/.test(column.trim())) return `${noun} ${column.trim() === "intime" ? "begins" : "ends"}`;
  const glued = gluedDate(column);
  if (glued === "Charted") return noun;
  const words = nameWords(glued ?? column);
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
  // "start_time" and "end_time" of a service level: a step called "Start" says nothing of what started.
  if (said.length === 1 && /^(start|begin|end)$/.test(said[0])) return `${noun} ${said[0]}s`;
  // "Open Time" of a table of incidents and of one of interactions: "Incident opened", "Interaction opened".
  if (said.length === 1 && OPENED[said[0]]) return `${noun} ${OPENED[said[0]]}`;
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
  /** Round LM-C225: columns whose dates past 2100 are real ones (hospital data moved in time). */
  far: ReadonlySet<string>;
  /** The column with the time of day of a date. */
  clocks: ReadonlyMap<string, string>;
  resource?: string;
  dayFirst: boolean;
  /** When its first step typically was. */
  start: number;
  /** Dates that say in every row what another of the table says ("verbatim_end_date"). */
  again?: Array<{ name: string; as: string }>;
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

/**
 * Round LM-C225: SAP writes who changed an order and when in CDHDR, and which fields in CDPOS, a row each. The two are one
 * table of changes: "Price changed", "Delivery date changed", with the value before and after. A field changed on several
 * items by one document is one change.
 */
export function changesTold(tables: readonly ParsedTable[]): readonly ParsedTable[] {
  const holding = (...names: string[]) => tables.find((table) => !table.records && names.every((name) => table.names.some((own) => plain(own) === name)));
  const head = holding("changenr", "udate"), fields = holding("changenr", "fname");
  if (!head || !fields || head === fields || tables.length < 3) return tables;
  const at = (table: ParsedTable, name: string) => table.names.findIndex((own) => plain(own) === name);
  const [number, field, kind, sheet] = ["changenr", "fname", "chngind", "tabname"].map((name) => at(fields, name)), said = [sheet, field, at(fields, "valuenew"), at(fields, "valueold")].filter((index) => index >= 0);
  const of = new Map<string, Map<string, string[]>>();
  for (const row of fields.rows) {
    const id = idText(row[number]), step = sapChange(row[field] ?? "", kind < 0 ? "" : row[kind] ?? "", sheet < 0 ? "" : row[sheet] ?? "");
    if (!id || !(row[field] ?? "").trim()) continue;
    const known = of.get(id) ?? new Map<string, string[]>();
    if (!known.has(step)) known.set(step, said.map((index) => row[index] ?? ""));
    of.set(id, known);
  }
  const names = [...head.names, ...said.map((index) => fields.names[index]), "Change"], own = at(head, "changenr");
  const rows = head.rows.flatMap((row) => { const known = of.get(idText(row[own])); return known ? [...known].map(([step, values]) => [...row, ...values, step]) : [[...row, ...said.map(() => ""), "Changed"]]; });
  return tables.flatMap((table) => table === fields ? [] : table === head ? [{ name: `${head.name} and ${fields.name}`, names, rows, steps: "Change" }] : [table]);
}

/** ServiceNow's audit of incidents tells their state by its number, as every instance has them from the start. */
const INCIDENT_STATES: Readonly<Record<string, string>> = { 1: "New", 2: "In Progress", 3: "On Hold", 6: "Resolved", 7: "Closed", 8: "Canceled" };

/** Different things a history of changes may say at most to be read as steps. */
const MOST_CHANGES = 60;
/**
 * Round LM-C225: a table of changes with a column of field names beside one of new values (Salesforce's CaseHistory2, Jira's
 * change log) opened beside the cases: each status is a step by its name, another field "Owner changed". All of its rows were
 * one step, "Case history2 created".
 */
function historyTold(table: ParsedTable): ParsedTable {
  if (table.steps !== undefined || table.records) return table;
  const log = changeLogColumns(table.names, [...sampleOf(table.rows)]);
  if (!log) return table;
  const field = table.names.indexOf(log.field), value = table.names.indexOf(log.value), kinds = new Set<string>();
  const audited = table.names.findIndex((name) => /^table_?name$/i.test(name.trim())), ofIncidents = audited >= 0 && table.names.some((name) => /^documentkey$/i.test(name.trim()))
    && table.rows.every((row) => (row[audited] ?? "").trim() === "incident" && ((row[field] ?? "").trim() !== log.preferred || Object.hasOwn(INCIDENT_STATES, (row[value] ?? "").trim())));
  const rows = table.rows.map((row) => {
    const what = (row[field] ?? "").trim(), said = (row[value] ?? "").trim(), to = ofIncidents && what === log.preferred ? INCIDENT_STATES[said] : said;
    // "created" with neither an old nor a new value (Salesforce) is what happened itself.
    const step = !what ? to : what === log.preferred ? /^-?\d+$/.test(to) ? `${what} ${to}` : to || `${what} removed` : /ed$/i.test(what) && !to ? what.charAt(0).toUpperCase() + what.slice(1) : `${what} changed`;
    kinds.add(step);
    return [...row, step];
  });
  const free = ["Change", "What changed", "Change (step)"].find((name) => !table.names.includes(name));
  if (kinds.size > MOST_CHANGES || !free) return table;
  // The step says which field it was: beside it "85% of the cases with Field “Owner” end with “Owner changed”" was a finding.
  const apart = <T,>(cells: readonly T[]) => cells.filter((_, at) => at !== field);
  return { ...table, names: [...apart(table.names), free], rows: rows.map(apart), steps: free };
}

/** Row by row the case of a table, "" for none. */
interface Link { cases: string[]; column: string; via?: number; reverse: boolean }

/** Round LM-C296: what a date column says in words of some rows ("cancelled") in a column of its own beside it. */
function wordsApart(table: ParsedTable): ParsedTable {
  const worded = table.records ? [] : tableDates(table.names, [...sampleOf(table.rows)]).dates.filter((date) => date.step && date.words && !table.names.includes(wordsColumn(date.name)));
  if (!worded.length) return table;
  const places = worded.map(({ name }) => table.names.indexOf(name));
  return { ...table, worded: worded.map(({ name, words }) => ({ column: name, words: words!.slice(0, 3), as: wordsColumn(name) })), names: [...table.names, ...worded.map(({ name }) => wordsColumn(name))], rows: table.rows.map((row) => [...row, ...places.map((at) => { const text = (row[at] ?? "").trim(); return saysMore(text) ? text : ""; })]) };
}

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

/**
 * Round LM-C225: one row of every stretch, not always at the same place of it: a purchase order's history has goods receipt
 * and invoice in turn, and every fourth row was a goods receipt, so its steps were not seen.
 */
export function* sampleOf(rows: readonly string[][]): Iterable<string[]> {
  const step = Math.max(1, Math.floor(rows.length / SAMPLE));
  for (let from = 0, stretch = 0; from < rows.length; from += step, stretch++) yield rows[Math.min(rows.length - 1, from + (stretch * 7919 + (stretch >> 3)) % step)];
}

/** What two times of one row must typically be apart to be two things that happened. */
const SOME_TIME = 5 * 60_000;
/** The rows two dates of one table must be the same in to be one. */
const SAME_ROWS = 20;

function sourceOf(table: ParsedTable): Source {
  const sample = [...sampleOf(table.rows)], noun = tableNoun(table.titled ?? table.name);
  const { dates: found, dayFirst } = tableDates(table.names, sample);
  const dated = new Set(found.map((date) => date.name));
  let dates = found.filter((date) => date.step).map((date) => date.name);
  const kindsOf = (name: string) => new Set(sample.map((row) => (row[table.names.indexOf(name)] ?? "").trim()).filter(Boolean)).size;
  // Round LM-C226: a table of one date whose rows a list of codes tells apart: "Chest X-ray", not "Procedure" for all of them.
  const said = table.said !== undefined && dates.length === 1 && kindsOf(table.said) > 1 && new Set(table.rows.map((row) => row[table.names.indexOf(table.said!)] ?? "")).size <= MOST_SAID ? table.said : undefined;
  // The "errorID" of a machine's errors ("error3") and the "failure" of its failures ("comp2") say which one each was: "Failure: comp2".
  // Round LM-C296: and the "Outcome Type" of the outcomes ("Outcome: Adoption"), which says how each one ended.
  const row = singular(nameWords(noun).pop() ?? "");
  const which = said === undefined && table.steps === undefined && dates.length === 1 ? table.names.find((name) => (singular(nameWords(whoseName(name)).join("")) === row || ENDED_AS.test(row) && nameWords(name).join(" ") === `${row} type`) && kindsOf(name) > 1 && kindsOf(name) <= MOST_SAID && kindsOf(name) <= 0.5 * sample.length && sample.every((row) => { const value = (row[table.names.indexOf(name)] ?? "").trim(); return !value || /^[\p{L}_ -]*\p{L}[\p{L}\d_ -]*$/u.test(value); })) : undefined;
  const named = table.steps ?? said ?? which ?? ownStepColumn(table.names, table.rows), coded = named === undefined ? table.names.find((name) => sapStepWords(name) && kindsOf(name) > 1) : undefined;
  const became = named === undefined && coded === undefined && nameWords(noun).some((word) => HISTORY.test(word)) ? BECAME.flatMap((said) => table.names.filter((name) => said.test(plain(name)) && kindsOf(name) > 1))[0] : undefined, column = named ?? coded ?? became;
  const kinds = column === undefined ? 0 : kindsOf(column);
  // "changed_at" of an order says when its row was last touched; of a status history it is when each status came.
  if (!dates.length && found.length === 1 && kinds > 1) dates = [found[0].name];
  const activity = dates.length > 0 && (table.steps !== undefined || kinds > 1 && kinds <= Math.max(2, sample.length * 0.5)) ? column : undefined;
  const roles = guessCsvRoles(table.names, sample.slice(0, 200));
  // Round LM-C225: of a ward's "intime" and "outtime" the one that every row has: nobody leaves after "discharge".
  if (activity && dates.length > 1) {
    const filled = (name: string) => found.find((date) => date.name === name)!.filled, most = Math.max(...dates.map(filled)), whole = dates.filter((name) => filled(name) >= 0.98 * most);
    dates = [roles.timestampColumn && whole.includes(roles.timestampColumn) ? roles.timestampColumn : whole[0]];
  }
  // Round LM-C225: when a laboratory's result was saved is nothing that was done for the patient.
  if (dates.length > 1 && dates.some((name) => gluedDate(name) === "Charted")) dates = dates.filter((name) => gluedDate(name) !== "Stored");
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
  // Round LM-C226: "verbatim_end_date" says of each row again when "drug_exposure_end_date" was.
  const again: Array<{ name: string; as: string }> = [], text = (row: readonly string[], name: string) => (row[table.names.indexOf(name)] ?? "").trim();
  const saysOf = (name: string) => nameWords(name).filter((word) => !DATE_WORD.test(word) && !nameWords(noun).includes(word));
  for (const name of dates.slice(1)) {
    const as = dates.find((other) => other !== name && !again.some((known) => known.name === other) && saysOf(other).some((word) => saysOf(name).includes(word)) && dates.indexOf(other) < dates.indexOf(name)
      && sample.every((row) => { const said = text(row, name), known = text(row, other); return !said || said === known || /^\d{4}-\d\d-\d\d$/.test(said) && known.startsWith(said); }) && sample.filter((row) => text(row, name)).length >= SAME_ROWS);
    if (as) again.push({ name, as });
  }
  dates = dates.filter((name) => !again.some((known) => known.name === name));
  const split = splitDateTimeColumns(table.names, sample.slice(0, 200)), clocks = new Map<string, string>();
  if (split && split.date !== split.time) clocks.set(split.date, split.time);
  if (split?.start && split.start.date !== split.start.time) clocks.set(split.start.date, split.start.time);
  // With no other text in a table its people were taken for its steps ("clerk" of the orders).
  const texts = (name: string) => { const values = sample.map((row) => (row[table.names.indexOf(name)] ?? "").trim()).filter(Boolean); return new Set(values).size > 1 && values.filter((value) => NUMBER.test(value)).length < 0.5 * values.length; };
  const people = roles.resourceColumn ?? table.names.find((name) => name !== activity && !dated.has(name) && personNamed(name) && texts(name)), resource = people && !dates.includes(people) ? people : undefined;
  const times = dates.length ? sample.map((row) => changeTime(dashedDate(row[table.names.indexOf(dates[0])] ?? "") ?? row[table.names.indexOf(dates[0])] ?? "", dayFirst)).filter(Number.isFinite).sort((a, b) => a - b) : [];
  return { table, noun, start: times[times.length >> 1] ?? Infinity, master: noun === "Item" || MASTER.test(nameWords(noun).pop() ?? ""), dates, dayFirst, far: new Set(found.filter((date) => date.far).map((date) => date.name)), clocks, dated, keys: keyColumns(table).filter((key) => !dated.has(table.names[key.index])), ...(activity ? { activity } : {}), ...(activity && activity === coded ? { words: sapStepWords(activity) } : activity && activity === which ? { words: (code: string) => code.trim() ? `${noun}: ${code.trim()}` : noun } : {}), ...(resource ? { resource } : {}), ...(again.length ? { again } : {}) };
}

/** The column of a table's steps, by its name. */
export const stepColumn = (names: readonly string[]): string | undefined => ["activity", "concept:name"].find((name) => names.includes(name)) ?? suggestCsvColumns(names).activityColumn;
const STANDS_AT = /(status|state|stage|phase|zustand|stand|etat|estado|stato)$/;
/** The rows of a table with cases of its own that are looked at to tell its steps by their values. */
const LOOKED_AT = 5000;
/**
 * Round LM-C225: the same, or where no heading of a log is there ("IncidentActivity_Type", "Assignment Group" and "DateStamp" of
 * a bank's incidents): a column named for steps by one of its words, that says something else within most cases that come back.
 */
export function ownStepColumn(names: readonly string[], rows: readonly string[][]): string | undefined {
  const named = stepColumn(names);
  if (named !== undefined) return named;
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows.slice(0, 200));
  // The status of an invoice is what became of it, whoever's invoices are counted: only a table of changes says it again for each.
  if (!caseColumn || !activityColumn || !timestampColumn || !surelyStep(activityColumn) || STANDS_AT.test(plain(activityColumn)) && keyColumns({ name: "", names: [...names], rows: rows as string[][] }).length) return undefined;
  const at = names.indexOf(caseColumn), step = names.indexOf(activityColumn), cases = new Map<string, { rows: number; first: string; other: boolean }>(), steps = new Set<string>();
  for (const row of rows.slice(0, LOOKED_AT)) {
    const id = idText(row[at]), what = (row[step] ?? "").trim();
    if (!id || !what) continue;
    steps.add(what);
    const known = cases.get(id);
    if (!known) cases.set(id, { rows: 1, first: what, other: false }); else { known.rows++; if (known.first !== what) known.other = true; }
  }
  const again = [...cases.values()].filter((known) => known.rows > 1);
  // Whether an agreement was kept is said of it, not done.
  if (cases.size < Math.max(3, steps.size) || [...steps].every((step) => /^(true|false|yes|no|y|n|0|1|ja|nein|oui|non)$/i.test(step))) return undefined;
  return again.length >= 0.5 * cases.size && again.filter(({ other }) => other).length >= 0.8 * again.length && steps.size > 1 && steps.size <= 0.2 * Math.min(rows.length, LOOKED_AT) ? activityColumn : undefined;
}
/** SAP names the order a delivery or an invoice came from "VBELV", "VGBEL" or "AUBEL", where the order has "VBELN". */
const namesKey = (column: string, key: string, table: ParsedTable) => namesTheKey(column, key, table) || /^vbeln$/i.test(key.trim()) && /^(vbelv|vgbel|aubel)$/i.test(column.trim())
  // Round LM-C225: a change document names what was changed "OBJECTID": the order's number in one of purchase orders.
  || /^objectid$/i.test(column.trim()) && /^(ebeln|banfn|vbeln|belnr|aufnr|matnr|lifnr|kunnr|qmnum)$/i.test(key.trim());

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
    named = (column) => namesKey(column, table.names[root.key], table);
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
        const index = linkColumn(sources[reverse ? other : at], key.ids, (column) => namesKey(column, to.names[key.index], to), allNumbers(key.ids),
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

/** The rows of dates of their own under one row of another table from which on they are the cases. */
const MANY_ROWS = 20;
/** An id of a person, who has a stay, an application or an order of their own. */
const SOMEONE = /^(subject|patient|person|guest|member|student|applicant)(id|nr|no|key|number|sk)$/;
/** The cases most of the tables lead to, and how each does; null when no two tables with dates share any. */
function* bestLinks(sources: readonly Source[]) {
  const roots: Array<{ table: number; key: number } | { column: string }> = [];
  // An order that names its one invoice has that number once a row, too: it is the invoice's.
  const borrowed = (at: number, key: KeyColumn) => key !== sources[at].keys[0] && sources.some(({ table, keys }, other) => other !== at && keys.length > 0
    && namesKey(sources[at].table.names[key.index], table.names[keys[0].index], table));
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
  const ofPerson = ({ root }: Found) => SOMEONE.test(plain("column" in root ? root.column : sources[root.table].table.names[root.key]));
  const beats = (a: Found, b: Found) => {
    const master = (found: Found) => Number(found.own >= 0 && sources[found.own].master);
    // Cases that hold more of the rows: an order not invoiced yet is lost where the cases are the invoices.
    const held = (found: Found, other: Found) => [...found.tables].reduce((sum, at) => other.tables.has(at) ? sum + linkedRows(found.links[at]!) : sum, 0);
    const rows = held(a, b) - held(b, a);
    return master(b) - master(a) || more(a, b) - more(b, a) || (Math.abs(rows) > 0.01 * held(a, b) ? rows : 0)
      || (Math.max(a.cases, b.cases) > 1.2 * Math.min(a.cases, b.cases) ? a.cases - b.cases : 0)
      // Round LM-C225: a stay of a patient, where nearly each patient has one: the stay is the case.
      || Number(ofPerson(b)) - Number(ofPerson(a))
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
  // Round LM-C226: 900 applications for 12 jobs, each with the days it was made, turned down or accepted on: the applications
  // are the cases, and the day a job was opened describes them. The log had 12 cases of 150 steps.
  const parent = best && best.own >= 0 && best.tables.size === 2 && best.tables.has(best.own) && !sources[best.own].activity && sources[best.own].dates.length === 1 ? best : null;
  const child = parent ? [...parent.tables].find((at) => at !== parent.own)! : -1;
  if (parent && sources[child].table.rows.length >= MANY_ROWS * parent.cases) {
    const own = yield* aloneLinks(sources, [child]);
    if (own) return own;
  }
  return best;
}

/**
 * Round LM-C225: incidents with the days they were opened, resolved and closed on, beside the people and the machines they
 * name: the dates of the one table are the steps of its rows. Null where it is not one alone, or has a single date.
 */
function* aloneLinks(sources: readonly Source[], giving: readonly number[]) {
  const [at] = giving, { keys, dates, activity, table } = sources[at];
  if (giving.length !== 1 || activity || dates.length < 2 || !keys.length) return null;
  // A machine's stops, each with its cause, its beginning and its end, are the steps of the machine: one row is one of them, not a case of two.
  const spans = dates.length === 2 && [/^(begin|start|von|from)/, /^(end|stop|finish|bis|to$|until)/].every((said) => dates.some((name) => nameWords(name).some((word) => said.test(word))));
  const { caseColumn, activityColumn } = guessCsvRoles(table.names, table.rows.slice(0, 200)), of = table.names.indexOf(caseColumn ?? "");
  if (spans && activityColumn && of >= 0 && !keys.some(({ index }) => index === of) && new Set(table.rows.map((row) => idText(row[of]))).size <= 0.5 * table.rows.length) return null;
  // Of a stay's own number and the patient's, where each came once, the stay's.
  const called = (test: (name: string) => boolean) => keys.find(({ index }) => test(plain(table.names[index])));
  const named = called((name) => (ID_ONLY.test(name) || ID_LIKE.test(name)) && !SOMEONE.test(name)) ?? called((name) => ID_LIKE.test(name)) ?? keys[0];
  const root = { table: at, key: named.index };
  return { root: root as { table: number; key: number } | { column: string }, links: yield* linksFor(sources, root) };
}

/** Whether a table is an event log already: a column of steps by its name, and a case that comes back. */
export function isEventTable(names: readonly string[], rows: readonly string[][]): boolean {
  const step = stepColumn(names);
  if (step === undefined || listsCodes({ name: "", names: [...names], rows: rows as string[][] }, step)) return false;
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
export const stepTablesLog = (tables: readonly ParsedTable[], alone = false): StepTablesLog | null => wholly(stepTablesSlices(tables, alone));

/** Round LM-C75: the same, pausing for the page: a million rows held it for some 7 s, without a way to stop. */
function* stepTablesSlices(tables: readonly ParsedTable[], alone = false): Slices<StepTablesLog | null> {
  if (tables.length < (alone ? 1 : 2) || tables.some((table) => table.records) || tables.reduce((sum, table) => sum + table.rows.length, 0) > STEP_TABLE_ROWS) return null;
  // Two event logs of the same cases (raw and cleaned), or two parts of one with other headers, are not one step each.
  if (tables.filter((table) => stepColumn(table.names) !== undefined).length > 1) return null;
  tables = wholeNumbers(changesTold(tables).map(historyTold)).map(wordsApart);
  const sources: Source[] = [];
  for (const table of tables) { sources.push(sourceOf(table)); yield; }
  // Round LM-C83: a table named "event" with a status, whose "event_history" tells each status it had: its rows are the
  // cases, and its own status is only the one they have now. Each row was taken for a step, and who reported it for the case.
  for (const [at, source] of sources.entries()) {
    const key = source.activity ? source.keys[0] : undefined;
    if (!key || !sources.some((other, index) => index !== at && other.activity && other.table.rows.length > source.table.rows.length
      && linkColumn(other, key.ids, (column) => namesKey(column, source.table.names[key.index], source.table), allNumbers(key.ids)) >= 0)) continue;
    delete source.activity;
    delete source.words;
    source.dates = [];
  }
  const giving = [...sources.keys()].filter((at) => gives(sources[at]));
  if (giving.length < (alone ? 1 : 2)) return null;
  const best = alone ? yield* aloneLinks(sources, giving) : yield* bestLinks(sources);
  if (!best) return null;
  const { root, links } = best, own = "table" in root ? root.table : -1;
  // Round LM-C223: scans of parcels ("Sendung", "Vorgang", "Zeit", "Depot") beside a list of depots with the day each
  // opened: the depots describe the scans. Their 40 numbers were taken for the cases, of 8 years each.
  if (own >= 0 && sources.some((_, at) => at !== own && links[at] && ownCases(sources[at].table, links[at]!.column) > MORE_CASES * sources[own].table.rows.length)) return null;
  const used = sources.map((source, at) => links[at] !== null && gives(source));

  // The steps' names, told apart by their table where two are alike.
  const stepsOf = sources.map((source) => source.activity ? [] : source.dates.map((date) => tableStepName(date, source.noun)));
  // Round LM-C225: "transfer" of the one and "Transfer" of the other are alike to who reads them.
  const alike = new Map<string, number>(), fold = (step: string) => step.toLowerCase();
  // The steps an event table names are steps, too ("Invoice receipt" of a purchase order's history).
  sources.forEach(({ activity, table, words }, at) => { if (used[at] && activity) for (const code of new Set([...sampleOf(table.rows)].map((row) => (row[table.names.indexOf(activity)] ?? "").trim()))) alike.set(fold(words?.(code) ?? code), 1); });
  stepsOf.forEach((steps, at) => { if (used[at]) for (const step of steps) alike.set(fold(step), (alike.get(fold(step)) ?? 0) + 1); });
  stepsOf.forEach((steps, at) => {
    const { noun, table, dates } = sources[at], own = [...steps];
    steps.forEach((step, index) => {
      if (own.filter((other) => other === step).length > 1) steps[index] = `${step} (${sapDateName(dates[index]) ?? dates[index].trim()})`;
      else if (alike.get(fold(step))! > 1) steps[index] = step === noun ? `${step} (${table.name.replace(/\.[a-z]+$/i, "")})` : `${noun}: ${step}`;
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
  const both = sameOfCase(sources, links, order.filter((at) => at !== own)), shownOnce = new Map<string, number>();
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
      const once = at !== own && both.has(plain(name)) && !(own >= 0 && sources[own].table.names.some((other) => plain(other) === plain(name))), known = once ? shownOnce.get(plain(name)) : undefined;
      if (known !== undefined) { kept[at].push([index, known]); return; }
      let shown = once && !taken.has(plain(name)) ? name : ID_ONLY.test(plain(name)) || at !== own && GENERIC.test(plain(name)) || taken.has(plain(name)) ? `${noun} ${name.replace(/^_+/, "")}` : name;
      for (let n = 2; taken.has(plain(shown)); n++) shown = `${noun} ${name} ${n}`;
      taken.add(plain(shown));
      kept[at].push([index, names.push(shown) - 1]);
      if (once) shownOnce.set(plain(name), names.length - 1);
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
        if (!id || !raw || namesNoDay(raw) || isFillerDate(raw, dayFirst) && !(source.far.has(date) && /(^|\D)2[12]\d\d(\D|$)/.test(raw))) return;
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
  const twice = saidTwice(events, sources, stepsOf, own);
  if (twice.length) {
    info.twice = twice.map(({ at, step, as, of }) => ({ step, table: sources[at].table.name, as, of: sources[of].table.name }));
    const out = new Set(twice.map(({ at, step }) => `${at}\u0000${step}`)), left = events.filter((event) => !out.has(`${event.at}\u0000${event.step}`));
    events.length = 0;
    for (const event of left) events.push(event);
    for (const { at, step } of twice) { const told = info.tables.find((table) => table.name === sources[at].table.name); if (told) told.steps = told.steps.filter((other) => other !== step); }
    info.tables = info.tables.filter((table) => table.steps.length > 0);
  }
  sources.forEach(({ again, table, noun }, at) => {
    if (used[at]) for (const { name, as } of again ?? []) (info.twice ??= []).push({ step: tableStepName(name, noun), table: table.name, as: stepsOf[at][sources[at].dates.indexOf(as)] ?? tableStepName(as, noun), of: table.name });
  });
  yield;
  sources.forEach((source, at) => { if (!used[at] && !links.some((link, other) => used[other] && link?.via === at)) info.skipped.push({ name: source.table.name, reason: links[at] ? "has no date of a step" : source.master ? "holds no steps" : "names none of the cases" }); });

  // Steps of one day are told apart by where they mostly stand: the order before its delivery.
  const byCase = new Map<string, Event[]>();
  yield* inChunks(events.length, (from, to) => { for (let at = from; at < to; at++) { const event = events[at], list = byCase.get(event.id); if (list) list.push(event); else byCase.set(event.id, [event]); } });
  const ranks = stepRanks(byCase.values(), own >= 0 ? stepsOf[own] : []);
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
  const worded = sources.flatMap(({ table }, at) => used[at] ? table.worded ?? [] : []);
  if (worded.length) info.worded = worded;
  return { names, rows, info };
}

/** Values that must be there to compare, and the share of them that must say the same. */
const ENOUGH_SAID = 20, SAID_ALIKE = 0.98;
/**
 * Round LM-C296: columns that several tables have under one name and that say the same of a case in each ("Breed" of a shelter's
 * intakes and of its outcomes). They stood in the log twice, each empty on the steps of the other table, so that nothing said by
 * them held for the whole case.
 */
function sameOfCase(sources: readonly Source[], links: ReadonlyArray<Link | null>, order: readonly number[]): ReadonlySet<string> {
  const holding = new Map<string, Array<[number, number]>>(), same = new Set<string>();
  for (const at of order) {
    const { table, dates, activity, resource } = sources[at];
    table.names.forEach((name, index) => { const key = plain(name); if (key && !ID_ONLY.test(key) && !dates.includes(name) && name !== activity && name !== resource) holding.set(key, [...holding.get(key) ?? [], [at, index]]); });
  }
  for (const [key, places] of holding) {
    if (places.length < 2 || new Set(places.map(([at]) => at)).size < places.length) continue;
    const said = new Map<string, string>();
    let compared = 0, alike = 0;
    for (const [at, index] of places) sources[at].table.rows.forEach((row, place) => {
      const id = links[at]!.cases[place], value = (row[index] ?? "").trim(), before = said.get(id);
      if (!id || !value) return;
      if (before === undefined) said.set(id, value); else { compared++; if (before === value) alike++; }
    });
    if (compared >= ENOUGH_SAID && alike >= SAID_ALIKE * compared) same.add(key);
  }
  return same;
}

/** What two tables may write down apart for one moment. */
const ONE_MOMENT = 60_000;
const stems = (text: string) => text.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean).map((word) => word.slice(0, 4));
/**
 * Round LM-C225: the dates of a table that a table of events has too, by a word of the same stem and at the same moment in nearly
 * every case: a stay's "admittime" and its first transfer "admit", a case's "ClosedDate" and the change to "Closed". Every
 * stay had both, one right after the other. A table whose only step it is keeps it, as its columns stand on that step.
 */
function saidTwice(events: ReadonlyArray<{ id: string; at: number; step: string; time: number }>, sources: readonly Source[], stepsOf: readonly string[][], own: number): Array<{ at: number; step: string; as: string; of: number }> {
  const told = new Set(sources.flatMap(({ activity }, at) => activity ? [at] : []));
  if (!told.size) return [];
  // The times of each step of the tables of events, case by case.
  const known = new Map<string, { of: number; step: string; times: Map<string, number[]> }>();
  for (const { id, at, step, time } of events) {
    if (!told.has(at)) continue;
    const key = `${at}\u0000${step}`, held = known.get(key) ?? { of: at, step, times: new Map<string, number[]>() }, times = held.times.get(id);
    if (times) times.push(time); else held.times.set(id, [time]);
    known.set(key, held);
  }
  const found: ReturnType<typeof saidTwice> = [];
  stepsOf.forEach((steps, at) => {
    const { dates, noun } = sources[at], what = new Set(stems(noun)), left = new Set(steps);
    steps.forEach((step, place) => {
      if (at !== own && left.size < 2) return;
      const words = new Set([...stems(step), ...nameWords(gluedDate(dates[place]) ?? dates[place]).filter((word) => !DATE_WORD.test(word)).map((word) => word.slice(0, 4))]);
      if (step !== noun) for (const word of what) words.delete(word);
      const rows = events.filter((event) => event.at === at && event.step === step);
      for (const { of, step: as, times } of known.values()) {
        if (!rows.length || !stems(as).some((word) => words.has(word))) continue;
        if (rows.filter(({ id, time }) => times.get(id)?.some((other) => Math.abs(other - time) <= ONE_MOMENT)).length < 0.95 * rows.length) continue;
        found.push({ at, step, as, of });
        left.delete(step);
        break;
      }
    });
  });
  return found;
}

/**
 * Where each step mostly stands in its cases: by days that differ, the share of the cases' other steps before it.
 * Round LM-C226: of steps this does not tell apart the first of the cases' own table (`own`) stands first: a film is
 * rented and paid at one moment, and "Payment" stood before "Rental".
 */
function stepRanks(cases: Iterable<ReadonlyArray<{ step: string; time: number }>>, own: readonly string[] = []): Map<string, number> {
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
  const share = (step: string) => all.get(step) ? before.get(step)! / all.get(step)! : 0.5;
  const start = own.filter((step) => all.has(step)).reduce<string | undefined>((first, step) => first === undefined || share(step) < share(first) ? step : first, undefined);
  const order = [...all.keys()].sort((a, b) => Number(b === start) - Number(a === start));
  return new Map(order.map((step, at) => [step, share(step) * order.length * 2 + at / (order.length + 1)]));
}

const GENERIC = /^(name|title|description|type|status|state|category|group|class|bezeichnung|typ|art)$/;
const cell = (value: string) => /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;

/** The log as a CSV file's parts, with the columns of the other tables its rows name (the orders' customers), and what was read. */
export const stepTablesCsv = (tables: readonly ParsedTable[], alone = false): StepTablesCsv | null => wholly(stepTablesCsvSlices(tables, alone));
export interface StepTablesCsv { parts: string[]; rows: number; own: number; info: StepTablesInfo; lookups?: LookupInfo }
/** `alone`: the dates of one of them, the others describing it, are enough. */
export function* stepTablesCsvSlices(tables: readonly ParsedTable[], alone = false): Slices<StepTablesCsv | null> {
  // Round LM-C226: the words of a list of codes first; a table and such a list are a log where its dates are.
  const codes = withNamesOfCodes(calledTables(tables)), called = withNamesOfPeople(codes.tables);
  tables = called.tables;
  const log = yield* stepTablesSlices(tables, alone);
  if (!log) return null;
  let { names, rows } = log;
  const { info } = log, own = names.length;
  // The case column is told by its name when the file opens: under a name that does not say so, by one that does.
  // Round LM-C225: after the other tables were added, which name it as before ("stay_id" of the triage).
  const caseAs = guessCsvRoles(names, rows.slice(0, 200)).caseColumn !== names[0] && !names.some((name) => plain(name) === "caseid");
  // A customer's "name" or "status" says whose it is.
  const rest = tables.filter((table) => info.skipped.some((other) => other.name === table.name))
    .map((table) => called.named.some(({ list }) => list === table.name) ? saidOfPeople(table) : table)
    .map((table) => ({ ...table, names: table.names.map((name) => GENERIC.test(plain(name)) ? `${tableNoun(table.titled ?? table.name)} ${name.trim().toLowerCase()}` : name) }));
  const plan = rest.length ? planLookups(names, rows.slice(0, 5000), rest, "the log") : null;
  let lookups: LookupInfo | undefined;
  if (plan?.steps.length) {
    const matched = plan.steps.map(() => 0);
    const joined: string[][] = [], own = rows;
    yield* inChunks(own.length, (from, to) => { for (const row of joinedRows(plan, own.slice(from, to), matched)) joined.push(row); });
    rows = joined;
    lookups = lookupInfo(plan, "the log", rows.length, matched);
    lookups.skipped = [];
    // A list of people that gave their names and has nothing else to add is told of by these.
    lookups.added = lookups.added.filter((table) => table.columns.length || !called.named.some(({ list }) => list === table.name));
    names = [...names, ...lookupNames(plan)];
    info.skipped = info.skipped.filter((other) => !plan.steps.some((step) => step.table.name === other.name || step.table.through?.includes(other.name)));
    // Round LM-C225: "employeeID" beside the employees is named for their list, not for who did it: the steps were done by "5".
    const at = names.indexOf("Resource"), by = names.indexOf("Resource name"), list = lookups.added.find((table) => table.column === "Resource" && table.columns.includes("Resource name"));
    if (list && at > 0 && by > at && rows.every((row) => !row[at] || NUMBER.test(row[at]))) {
      rows = rows.map((row) => { const cells = row.filter((_, index) => index !== by); if (row[by]) cells[at] = row[by]; return cells; });
      names = names.filter((_, index) => index !== by);
      list.columns = list.columns.filter((name) => name !== "Resource name");
      if (list.choices) list.choices = list.choices.filter(({ name }) => name !== "Resource name");
      if (!list.columns.length) lookups.added = lookups.added.filter((table) => table !== list);
      called.named.push({ list: list.name, columns: [list.key] });
    }
  }
  if (caseAs && !names.some((name) => plain(name) === "caseid")) { info.caseAs = "Case ID"; names = [info.caseAs, ...names.slice(1)]; }
  if (called.named.length + codes.named.length) { info.named = [...codes.named, ...called.named]; info.skipped = info.skipped.filter((other) => !called.named.some(({ list }) => list === other.name)); }
  const parts = [names.map(cell).join(",") + "\n"];
  for (let from = 0; from < rows.length; from += 5_000) { parts.push(rows.slice(from, from + 5_000).map((row) => row.map(cell).join(",")).join("\n") + "\n"); yield; }
  return { parts, rows: rows.length, own, info, ...(lookups?.added.length ? { lookups } : {}) };
}

const count = (value: number) => value.toLocaleString("en-US");
const listed = (items: readonly string[]) => items.length > 5 ? `${items.slice(0, 4).join(", ")} and ${items.length - 4} more` : items.join(", ").replace(/, ([^,]*)$/, " and $1");

/** The Event log's note: which table gave which steps, and by which columns they were put together. */
export function stepTablesText(info: StepTablesInfo): string {
  const parts = info.tables.map((table) => `${listed(table.steps.map((step) => `“${step}”`))} from ${table.name} (${count(table.rows)} row${table.rows === 1 ? "" : "s"}${table.via ? `, by “${table.column}” through ${table.via}` : ""})`);
  const unlinked = info.tables.filter((table) => table.unlinked > 0).map((table) => `${count(table.unlinked)} row${table.unlinked === 1 ? "" : "s"} of ${table.name}`);
  const cases = `“${info.caseColumn}”${info.caseAs ? ` (the column “${info.caseAs}”)` : ""}`;
  return (info.tables.length === 1 ? `The steps of this log's cases, told by ${cases}, come from one table: ${parts[0]}.` : `This log was put together from ${info.tables.length} tables, every date in them a step of its ${cases}: ${parts.join("; ")}.`)
    + (unlinked.length ? ` Left out, for naming no known “${info.caseColumn}”: ${listed(unlinked)}.` : "")
    + (info.twice?.length ? ` ${listed(info.twice.map(({ step, table, as, of }) => `“${step}” of ${table} is “${as}” of ${of}`))}, at the same moment, and stand${info.twice.length === 1 ? "s" : ""} in the log once.` : "")
    + (info.unread ? ` ${count(info.unread)} date${info.unread === 1 ? "" : "s"} could not be read and made no step.` : "")
    + (info.dayPlaced ? ` ${count(info.dayPlaced)} date${info.dayPlaced === 1 ? "" : "s"} without a time of day stand${info.dayPlaced === 1 ? "s" : ""} beside the other steps of that day.` : "")
    + (info.worded ?? []).map(({ column, words, as }) => ` Where “${column}” says ${words.map((word) => `“${word}”`).join(" or ")} instead of a date there is no such step; the word is kept in “${as}”.`).join("")
    + (info.named ?? []).map(({ list, columns }) => ` The numbers in ${listed(columns.map((name) => `“${name}”`))} are read as the names in ${list}.`).join("")
    + (info.skipped.length ? ` Not used: ${info.skipped.map((table) => `${table.name} (${table.reason})`).join(", ")}.` : "");
}
