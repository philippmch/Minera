// Round LM-C371: a list of cases from elsewhere: the thirty orders the auditor picked, the complaints a colleague sent in
// a mail, the key customers of a sheet. The search reads one line as words that must all be found, so such a list could
// only be filtered to by opening it as a second log or by a click on each. Here it is read as it comes: a column copied
// out of Excel, a whole table of which one column names the cases, numbers between commas, or the text of a mail; and the
// log is asked what the list is of: its cases, or the values of one of its columns.

import { csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { inChunks, type Slices } from "./slices";
import { cellAt, leanLog, tellTexts } from "./lean-cases";
import type { AddedColumn } from "./added-columns";
import type { Trace } from "./types";

/** One way to read the list: what it names, each as written, and the column of the table it stood in. */
export interface ListReading { items: readonly string[]; /** A table's column, by its header. */ column?: string; /** Words taken out of running text: those that name nothing are no news. */ prose?: boolean; /** The list's further columns. */ beside?: readonly string[]; /** The table, the names of its columns first, and the place of this one. */ table?: { rows: readonly (readonly string[])[]; at: number }; }

/** What the list is of: the cases themselves, or a column of the log (its key as a condition names it). */
export interface ListTarget { kind: "case" | "column"; key: string; label: string; }

export interface ListMatch {
  target: ListTarget;
  reading: ListReading;
  /** How many different things the list names. */
  named: number;
  /** How many of them the log has. */
  held: number;
  /** Lines that only say again what another did. */
  repeated: number;
  /** Those the log does not have, as written. */
  missing: readonly string[];
  /** The column's values, as the log writes them; none where the list is of cases. */
  values: readonly string[];
  /** The cases it comes to, by their place. */
  cases: readonly number[];
  /** One that the log writes another way: "45001" on the list, "PO-45001" in the log. */
  apart?: readonly [list: string, log: string];
}

/** As many lines are read; a list of more is a log. */
export const MOST_ITEMS = 200_000;

const tidy = (text: string): string => {
  const plain = text.normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim().replace(/^(["'“”„«»‘’])(.*)["'“”«»‘’]$/su, "$2").trim();
  return /^-?\d+\.0+$/.test(plain) ? plain.replace(/\.0+$/, "") : plain;
};
const exact = (text: string): string => tidy(text).toLowerCase();
/** Without its marks and the noughts in front: "#4711", "0000004711" and "4711" are one number. */
const loose = (text: string): string => exact(text).replace(/[^\p{L}\p{N}]/gu, "").replace(/^0+(?=.)/, "");
/** The one number in it, and what stands in front: "PO-45001" is 45001 after "po". */
const numbered = (text: string): readonly [prefix: string, number: string] | null => {
  const found = /^([^\d]{0,20}?)0*(\d{3,})$/u.exec(exact(text));
  return found && [found[1].replace(/[^\p{L}]/gu, ""), found[2]];
};
/** What it looks like: letters as a, digits as 0, each run once; of a number alone also how long it is: "2026" is not one of the orders 45012 and 45077. */
const shape = (text: string): string => /^\d+$/.test(text) ? text.replace(/\d/g, "0") : exact(text).replace(/\p{L}+/gu, "a").replace(/\d+/g, "0");

/** The ways a text can be a list, the plainest first. `name`: of the file it is from. */
export function listReadings(text: string, name = "list.txt"): ListReading[] {
  const body = text.replace(/^\uFEFF/, "");
  const lines = body.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean).slice(0, MOST_ITEMS), readings: ListReading[] = [];
  if (!lines.length) return readings;
  const records = csvRecords(body, false, MOST_ITEMS), tabs = records[0]?.includes("\t");
  const delimiter = tabs ? "\t" : delimiterForHeader(name, records[0] ?? "", records.slice(1, 21)) ?? ",";
  const rows = records.map((record) => csvHeaderNames(record, delimiter)), width = rows[0]?.length ?? 0;
  // A table: most of its rows are as wide as the first.
  if (width > 1 && rows.length > 1 && rows.filter((row) => row.length === width).length >= rows.length * 0.8) {
    const head = rows[0].map(tidy);
    for (let at = 0; at < width; at++) {
      const items = rows.map((row) => tidy(row[at] ?? "")).filter(Boolean);
      if (items.length) readings.push({ items, ...(head[at] ? { column: head[at] } : {}), beside: head.filter((other, place) => place !== at && other), table: { rows, at } });
    }
  }
  readings.push({ items: lines.map((line) => tidy(line.replace(/^[-*•·]\s+/, "").replace(/[,;]$/, ""))).filter(Boolean) });
  if (/[,;|\t]/.test(body)) readings.push({ items: body.split(/[,;|\t\r\n]+/).map(tidy).filter(Boolean).slice(0, MOST_ITEMS) });
  const words = body.split(/[\s,;|()[\]{}<>]+/).map((word) => tidy(word.replace(/^["'“”„«»‘’]+|["'“”«»‘’.:!?]+$/gu, ""))).filter(Boolean);
  if (words.length > 1 && words.every((word) => /\d/.test(word))) readings.push({ items: words.slice(0, MOST_ITEMS) });
  // Of running text only what looks like a number somebody gave out: "Bo" and "12 May" are in every mail.
  else { const numbers = words.filter((word) => /\d.*\d.*\d/su.test(word) || /\p{L}/u.test(word) && /\d/.test(word)); if (numbers.length) readings.push({ items: numbers.slice(0, MOST_ITEMS), prose: true }); }
  return readings;
}

/** The names a log has of one kind, to be asked for what a list calls them. */
class Names {
  private readonly exactly = new Map<string, number>();
  private loosely: Map<string, number> | null = null;
  private byNumber: Map<string, number> | null = null;
  readonly texts: string[] = [];

  /** The place of a name, which may have been told before. */
  add(text: string): number {
    const key = exact(text);
    let at = this.exactly.get(key);
    if (at === undefined) { this.exactly.set(key, at = this.texts.length); this.texts.push(text); }
    return at;
  }

  private told(read: (text: string) => string | null): Map<string, number> {
    const all = new Map<string, number>();
    // What two names share names neither of them.
    this.texts.forEach((text, at) => { const key = read(text); if (key) all.set(key, all.has(key) ? -1 : at); });
    return all;
  }

  /** The place each of `items` has (-1: none): as it is written, without marks and noughts, then by its number alone. */
  find(items: readonly string[]): { at: Int32Array; apart?: [string, string] } {
    const at = Int32Array.from(items, (item) => this.exactly.get(exact(item)) ?? -1);
    const left = () => at.some((place) => place < 0);
    let apart: [string, string] | undefined;
    const take = (index: number, place: number | undefined) => { if (place === undefined || place < 0) return; at[index] = place; apart ??= [items[index], this.texts[place]]; };
    if (left()) {
      this.loosely ??= this.told(loose);
      items.forEach((item, index) => { if (at[index] < 0) { const key = loose(item); if (key) take(index, this.loosely!.get(key)); } });
    }
    // "45001" for "PO-45001", or the other way round: only where each side puts the same letters in front of all of its
    // numbers, and only one of them does: "SO-45001" is not "PO-45001".
    if (left()) {
      const own = new Set<string>(), theirs = new Set<string>();
      for (const text of this.texts) { const read = numbered(text); if (read) own.add(read[0]); if (own.size > 1) break; }
      const open = items.flatMap((item, index) => { if (at[index] >= 0) return []; const read = numbered(item); if (read) theirs.add(read[0]); return read ? [[index, read[1]] as const] : []; });
      if (own.size === 1 && theirs.size === 1 && [...own, ...theirs].some((letters) => !letters)) {
        this.byNumber ??= this.told((text) => numbered(text)?.[1] ?? null);
        for (const [index, number] of open) take(index, this.byNumber.get(number));
      }
    }
    return { at, ...(apart ? { apart } : {}) };
  }
}

/** A reading held against names: how many of the different things it lists are among them. */
function held(reading: ListReading, names: Names): Omit<ListMatch, "target" | "cases" | "values"> & { places: Set<number> } {
  const seen = new Map<string, string>();
  for (const item of reading.items) { const key = exact(item); if (!seen.has(key)) seen.set(key, item); }
  const items = [...seen.values()], { at, apart } = names.find(items), places = new Set<number>(), missing: string[] = [];
  let head = false;
  items.forEach((item, index) => {
    if (at[index] >= 0) places.add(at[index]);
    // The first line of a column is its name, unless the log has it.
    else if (!index && !reading.prose && items.length > 1 && !/\d/.test(item) && (reading.column !== undefined || items.slice(1).some((other) => /\d/.test(other)))) head = true;
    else missing.push(item);
  });
  const known = reading.prose ? new Set(items.filter((_, index) => at[index] >= 0).map(shape)) : null;
  const gone = known ? missing.filter((item) => /\d/.test(item) && known.has(shape(item))) : missing;
  const named = known ? places.size + gone.length : items.length - Number(head);
  return { reading, named, held: places.size, repeated: known ? 0 : Math.max(0, reading.items.length - items.length), missing: gone, places, ...(apart ? { apart } : {}) };
}

/** Of several readings the one most of which the log has; of equal ones the first. */
function bestReading(readings: readonly ListReading[], names: Names) {
  let best: ReturnType<typeof held> | null = null;
  for (const reading of readings) {
    const own = held(reading, names);
    if (own.held && (!best || own.held > best.held || own.held === best.held && own.missing.length < best.missing.length)) best = own;
  }
  return best;
}

/** The columns of the log a list could be of: the cases' own, who did the steps, and the steps' other columns. */
function* columnNames(traces: readonly Trace[]): Slices<{ target: ListTarget; names: Names }[]> {
  const own = new Map<string, Names>(), step = new Map<string, Names>(), resource = new Names(), lean = leanLog(traces);
  const into = (map: Map<string, Names>, key: string, value: string) => { let names = map.get(key); if (!names) map.set(key, names = new Names()); names.add(value); };
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index], attributes = trace.attributes;
      for (const key in attributes) { const value = attributes[key]; if (value) into(own, key, value); }
      if (!lean) for (const event of trace.events) {
        if (event.resource) resource.add(event.resource);
        for (const key in event.attributes) { const value = event.attributes[key]; if (value) into(step, key, value); }
      }
    }
  });
  if (lean) {
    const who = lean.marks(null);
    if (who) tellTexts(who, (text) => { if (text) resource.add(text); });
    for (const key of lean.columnEvents().keys()) { yield; const marks = lean.marks(key); if (marks) tellTexts(marks, (text) => { if (text) into(step, key, text); }); }
  }
  return [
    ...[...own].map(([key, names]) => ({ target: { kind: "column" as const, key: `case:${key}`, label: key }, names })),
    ...(resource.texts.length ? [{ target: { kind: "column" as const, key: "org:resource", label: "Who worked on it" }, names: resource }] : []),
    ...[...step].filter(([key]) => !["concept:name", "org:resource", "lifecycle:transition"].includes(key)).map(([key, names]) => ({ target: { kind: "column" as const, key, label: own.has(key) ? `${key} (of the steps)` : key }, names })),
  ];
}

/** The cases that have one of `values` in the column. */
function* casesWith(traces: readonly Trace[], key: string, values: ReadonlySet<string>): Slices<number[]> {
  const cases: number[] = [], own = key.startsWith("case:") ? key.slice(5) : null;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index], has = (value: string | null | undefined) => !!value && values.has(value);
      if (own !== null ? has(trace.attributes?.[own]) : trace.events.some((event) => has(key === "org:resource" ? event.resource : cellAt(event, key)))) cases.push(index);
    }
  });
  return cases;
}

/**
 * What the list is of, the likeliest first: the cases, then the columns that hold at least half of what it names. Columns
 * are looked at only where the log's cases are not all the list names.
 */
export function* caseListSlices(traces: readonly Trace[], readings: readonly ListReading[]): Slices<ListMatch[]> {
  if (!readings.length || !traces.length) return [];
  const ids = new Names(), cases = new Map<number, number[]>();
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) { const at = ids.add(traces[index].case_id), same = cases.get(at); if (same) same.push(index); else cases.set(at, [index]); }
  });
  const share = ({ held: has, named }: { held: number; named: number }) => has / Math.max(1, named), found: ListMatch[] = [];
  const own = bestReading(readings, ids);
  if (own) { const { places, ...rest } = own; found.push({ ...rest, target: { kind: "case", key: "", label: "the cases" }, values: [], cases: [...places].flatMap((at) => cases.get(at)!).sort((a, b) => a - b) }); }
  if (found.length && share(found[0]) === 1) return found;
  for (const { target, names } of yield* columnNames(traces)) {
    yield;
    const best = bestReading(readings, names);
    if (!best || share(best) < 0.5) continue;
    const { places, ...rest } = best;
    // The same name in other letters is a value of its own in the log.
    const wanted = new Set([...places].map((at) => exact(names.texts[at]))), values = new Set<string>();
    for (const value of allValues(traces, target.key)) if (wanted.has(exact(value))) values.add(value);
    found.push({ ...rest, target, values: [...values], cases: yield* casesWith(traces, target.key, values) });
  }
  // A table of cases also has their suppliers, all of them known, and one case that is not: it is a list of cases.
  const cased = ({ match }: { match: ListMatch }) => Number(match.target.kind === "case" && share(match) >= 0.5);
  return found.map((match, at) => ({ match, at })).sort((a, b) => cased(b) - cased(a) || share(b.match) - share(a.match) || Number(b.match.target.kind === "case") - Number(a.match.target.kind === "case") || a.at - b.at).map(({ match }) => match);
}

/** Every value of a column as written, once each. */
function allValues(traces: readonly Trace[], key: string): Set<string> {
  const all = new Set<string>(), lean = leanLog(traces), who = key === "org:resource";
  if (key.startsWith("case:")) { for (const trace of traces) { const value = trace.attributes?.[key.slice(5)]; if (value) all.add(value); } return all; }
  if (lean) { const marks = lean.marks(who ? null : key); if (marks) tellTexts(marks, (text) => { if (text) all.add(text); }); return all; }
  for (const trace of traces) for (const event of trace.events) { const value = who ? event.resource : cellAt(event, key); if (value) all.add(value); }
  return all;
}

const count = (value: number) => value.toLocaleString("en-US");

/** What was found, in a sentence: "28 of the 30 on the list are cases of this log." */
export function listSentence({ target, named, held: has, cases, reading, apart }: ListMatch): string {
  const from = reading.column ? ` (its column “${reading.column}”)` : "", way = apart ? ` “${apart[0]}” is read as “${apart[1]}”.` : "";
  const of = reading.prose ? has === named ? named === 1 ? "The one the text names" : `All ${count(named)} the text names` : `${count(has)} of the ${count(named)} the text names`
    : has === named ? named === 1 ? "The one on the list" : `All ${count(named)} on the list` : `${count(has)} of the ${count(named)} on the list`;
  const one = has === 1;
  return target.kind === "case" ? `${of}${from} ${one ? "is a case" : "are cases"} shown here.${way}`
    : `${of}${from} ${one ? "is a value" : "are values"} of “${target.label}”, which ${cases.length === 1 ? "1 case has" : `${count(cases.length)} cases have`}.${way}`;
}

/** How the filter calls them: "cases of “audit sample”". */
export const listWords = (name: string | null): string => name ? `cases on the list “${name}”` : "cases on a list";

/** As many cases are named by a column of a list at most: the browser keeps it with the filters. */
const MOST_NAMED = 50_000;
/**
 * What the list says of its cases beside their number (an auditor's finding, a colleague's remark), as columns of the log:
 * a value for each case it names, and both where two lines name one. `ids`: of every case of the log, also those the
 * filters leave out; `taken`: what keeps a column from being called so. What the log says of them in the same words is none.
 */
export function* listColumnSlices(match: ListMatch, traces: readonly Trace[], ids: readonly string[], list: string, taken: (name: string, made: readonly AddedColumn[]) => boolean): Slices<AddedColumn[]> {
  const { table } = match.reading, made: AddedColumn[] = [];
  if (!table || match.reading.column === undefined || table.rows.length > MOST_NAMED) return made;
  const names = new Names(), all = match.target.kind === "case" ? ids : match.values, rows = table.rows.slice(1);
  yield* inChunks(all.length, (from, to) => { for (let index = from; index < to; index++) names.add(all[index]); });
  const { at } = names.find(rows.map((row) => tidy(row[table.at] ?? ""))), key = match.target.kind === "case" ? "case:concept:name" : match.target.key;
  for (const [place, head] of table.rows[0].entries()) {
    const wanted = tidy(head);
    if (place === table.at || !wanted) continue;
    yield;
    const told = new Map<number, Set<string>>();
    rows.forEach((row, index) => { const value = tidy(row[place] ?? ""); if (at[index] < 0 || !value) return; const own = told.get(at[index]); if (own) own.add(value); else told.set(at[index], new Set([value])); });
    if (!told.size) continue;
    let name = wanted;
    if (taken(name, made)) {
      const said = new Map([...told].map(([index, values]) => [names.texts[index], [...values].join(", ")]));
      if (match.target.kind === "case" && match.cases.every((index) => { const { case_id, attributes } = traces[index], own = said.get(case_id); return own === undefined || exact(attributes?.[wanted] ?? "") === exact(own); })) continue;
      for (let more = 1; taken(name, made); more++) name = `${wanted} (on the list${more > 1 ? ` ${more}` : ""})`;
    }
    const by = new Map<string, string[]>();
    for (const [index, values] of told) { const value = [...values].join(", "), own = by.get(value); if (own) own.push(names.texts[index]); else by.set(value, [names.texts[index]]); }
    made.push({ name, kind: "rules", rules: [...by].map(([value, values]) => ({ value, when: [[{ kind: "value", key, values }]] })), list });
  }
  return made;
}

/** How many of those not found are cases of the whole log, which the filters leave out now. */
export function alsoAmong(missing: readonly string[], ids: readonly string[]): number {
  const names = new Names();
  for (const id of ids) names.add(id);
  return names.find(missing).at.reduce((sum, at) => sum + Number(at >= 0), 0);
}

/** As much of a file is read as a list. */
const MOST_BYTES = 32 << 20;

/** A file with a list as text: a plain text or CSV as it is, anything else the way the start page reads it. */
export async function listFileText(file: File, signal?: AbortSignal): Promise<string> {
  const { openableLogFile, utf8TableFile } = await import("./opened-log-file");
  const read = /\.(csv|tsv|txt)$/i.test(file.name) ? await utf8TableFile(file, signal) : await openableLogFile(file, signal);
  if (read.size > MOST_BYTES) throw new Error("This file is too large for a list: it may be a log of its own. Open it from the start page, or put it beside this log under “Prepare data”.");
  return read.text();
}

/** `many` of `total` places drawn at random, in order: a sample to look into where there is no list. */
export function drawn(total: number, many: number, random: () => number = Math.random): number[] {
  const places = Array.from({ length: total }, (_, place) => place), size = Math.min(total, Math.max(0, Math.floor(many)));
  for (let at = 0; at < size; at++) { const other = at + Math.floor(random() * (total - at)), held = places[at]; places[at] = places[other]; places[other] = held; }
  return places.slice(0, size).sort((a, b) => a - b);
}
