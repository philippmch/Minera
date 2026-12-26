// Round LM-C87: parts of one export whose columns are not quite the same.
//
// A process exported every month gets a column from some month on, loses one, has two in another order, or is saved
// once with commas and once with semicolons. Opened together, one such file had all of them refused ("has also
// “Channel” … open them one at a time"). Files that hold the case, step and time under the same names, and most of
// their other columns too, are now written under one header before they are put together: each value under its
// column, and an empty cell where a file has no such column. A log over them names the columns not every file had.
// A month saved again from Excel also writes its dates and amounts another way ("3/7/2025 8:15" under
// "2025-03-07 08:15:00", "12,5" under "12.5"): read as one column they were text, and the log had no durations.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { plainAmount } from "./csv-amounts";
import { guessCsvRoles, looksLikeDate, personNamed } from "./csv-column-guess";
import { keepMended, mendedNote, mendedTable } from "./csv-mended";
import { changeTime } from "./csv-activity-join";
import { ownParts } from "./csv-file-cases";
import { headedTable, namesTheKey, tableSample } from "./lookup-join";
import { callsOf } from "./table-calls";
import { looseTimeText } from "./loose-times";
import { nextTurn } from "./slices";
import { isEventTable } from "./step-tables";

export interface UnionNote {
  /** Columns not every file has, and the files that do. */
  partly: Array<{ column: string; files: string[] }>;
  /** Columns read under another file's name for them. */
  renamed: Array<{ column: string; as: string; file: string }>;
  /** Columns whose dates or amounts the files write in different ways. */
  written: string[];
  files: number;
  /** Round LM-C226: steps two files name alike under headings of their own, told apart by the file each is from. */
  apart?: string[];
  /** Round LM-C154: a case that a later file has without such a column keeps what an earlier one says of it. */
  kept?: boolean;
}

/** Which of a file's columns every part has, to find a row two parts of different columns both hold. */
export interface PartColumns { /** Parts with the same value have the same columns. */ set: number; common: number[]; delimiter: string; /** The places of columns it has not. */ lacks: ReadonlySet<number>; }
const parts = new WeakMap<File, PartColumns>();
export const partColumns = (file: File): PartColumns | undefined => parts.get(file);

/** "Case ID", "case_id" and "CaseID" are one name. */
const plain = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[\p{M}\s_.\-:/]+/gu, "") || name;
/** The names of a table, a second "Status" told from the first. */
const keysOf = (names: readonly string[]): string[] => {
  const seen = new Map<string, number>();
  return names.map((name) => { const key = plain(name), count = (seen.get(key) ?? 0) + 1; seen.set(key, count); return count > 1 ? `${key} ${count}` : key; });
};

type Sample = Awaited<ReturnType<typeof tableSample>>;
type Roles = [string, string, string];
const rolesOf = ({ names, rows }: Sample): Roles | null => {
  const { caseColumn, activityColumn, timestampColumn } = guessCsvRoles(names, rows.slice(0, 200));
  return caseColumn && activityColumn && timestampColumn ? [caseColumn, activityColumn, timestampColumn] : null;
};

const whoColumn = ({ names, rows }: { names: readonly string[]; rows: readonly string[][] }): string | undefined => guessCsvRoles(names, rows.slice(0, 200)).resourceColumn;

/**
 * Round LM-C220: whether a table that no heading tells to be one of events ("What happened", "Ablauf") is one by its values:
 * cases that come back, and a few things that happen again and again. Its parts must be headed alike in nearly all columns.
 */
function eventsByValue({ names, rows }: Sample, roles: Roles | null): boolean {
  if (!roles || rows.length < 20) return false;
  const [cases, steps] = roles.map((role) => { const at = names.indexOf(role); return rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); });
  // Round LM-C224: a helpdesk's comments are no log whose steps are the numbers of who wrote them.
  if (personNamed(roles[1]) || steps.every((value) => /^\d+$/.test(value))) return false;
  // Round LM-C223: the customers beside a list of what they did are no events of their segment: a case has no hundred of them.
  return new Set(cases).size <= 0.6 * cases.length && new Set(cases).size * MOST_EVENTS >= cases.length && new Set(steps).size <= Math.min(60, steps.length / 5) && new Set(steps).size > 1;
}
const NEARLY_ALL = 0.75;
/** Rows a case has on average at most in a table that is one of events by its values alone. */
const MOST_EVENTS = 40;

/**
 * Round LM-C223: whether one of two tables lists the things a column names, once each, and the other names them again and again: customers and what
 * they did. Put under one header, the customers' segments stood among the subscriptions' numbers.
 */
function describesTheOther(base: { keys: readonly string[]; rows: readonly string[][] }, table: Sample): boolean {
  const own = keysOf(table.names);
  return base.keys.some((key, at) => {
    const place = own.indexOf(key);
    if (place < 0) return false;
    const sides = [base.rows.map((row) => row[at]), table.rows.map((row) => row[place])].map((values) => values.map((value) => (value ?? "").trim()).filter(Boolean));
    if (sides.some((values) => values.length < 20 || values.every(looksLikeDate))) return false;
    const [once, again] = sides.map((values) => new Set(values).size / values.length);
    return Math.max(once, again) === 1 && Math.min(once, again) <= 0.6;
  });
}

/** Round LM-C224: whether one of two tables names the rows of the other by number ("ticket_id" of the comments and the "id" of tickets.csv): two kinds of things, not parts of one export. */
const namesRowsOf = (table: Sample, other: Sample, title: string | { name: string; called?: string }): boolean => other.names.some((key, at) => {
  const ids = other.rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), held = new Set(ids);
  if (ids.length < 5 || held.size < ids.length) return false;
  return table.names.some((name, place) => {
    if (plain(name) === plain(key) || !namesTheKey(name, key, title)) return false;
    const values = table.rows.map((row) => (row[place] ?? "").trim()).filter(Boolean);
    return values.length > 0 && values.filter((value) => held.has(value)).length >= values.length / 2;
  });
});

/**
 * Round LM-C121: "What" for "Step": the column that holds what the base's does, whatever it is called: the same steps, orders
 * most of which are the base's too, or the one date. -1 where none or several do.
 */
function sameValues(base: { names: string[]; roles: Roles; rows: readonly string[][] }, table: Sample, role: number): number {
  const cells = (rows: readonly string[][], at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), held = new Set(cells(base.rows, base.names.indexOf(base.roles[role])));
  const found = table.names.flatMap((_, at) => {
    const values = cells(table.rows, at);
    if (values.length < Math.max(3, table.rows.length * 0.8)) return [];
    const same = role === 2 ? values.filter(looksLikeDate).length : new Set(values.filter((value) => held.has(value))).size;
    return same >= (role === 2 ? values.length * 0.9 : new Set(values).size * (role ? 0.8 : 0.5)) && (role === 2 || same > 1 && !values.every(looksLikeDate)) ? [at] : [];
  });
  return found.length === 1 ? found[0] : -1;
}

/**
 * Round LM-C225: whether two tables of one system tell other things of the same cases: a hospital's transfers between wards and
 * its changes of service both head the stay "hadm_id" and hold the same stays, but their steps have not one name in common, and
 * neither these nor their times are headed alike. Put under one header, "NSURG" stood among "admit" and "discharge".
 */
function otherStepsOf(base: { names: string[]; roles: Roles; rows: readonly string[][] }, table: Sample, step: string): boolean {
  const values = (names: readonly string[], rows: readonly string[][], name: string) => { const at = names.indexOf(name); return new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)); };
  const id = table.names.find((name) => plain(name) === plain(base.roles[0]));
  if (id === undefined) return false;
  const steps = values(base.names, base.rows, base.roles[1]), theirs = values(table.names, table.rows, step);
  if ([...theirs].some((value) => steps.has(value))) return false;
  const cases = values(base.names, base.rows, base.roles[0]), known = values(table.names, table.rows, id);
  return [...known].filter((value) => cases.has(value)).length >= 0.3 * Math.min(cases.size, known.size);
}

/**
 * What a table's columns are called in `base`: its own names, but for a case, step or time column `base` has under
 * another name. Null where the two are not parts of one export: a table that describes the cases, or other steps.
 */
function namesIn(base: { keys: string[]; names: string[]; roles: Roles; rows: readonly string[][]; byValue: boolean }, table: Sample): { keys: string[]; renamed: Array<[string, string]> } | null {
  const keys = keysOf(table.names), renamed: Array<[string, string]> = [];
  let own: Roles | null | undefined;
  for (const [at, role] of base.roles.entries()) {
    const key = base.keys[base.names.indexOf(role)];
    if (keys.includes(key)) continue;
    own = own === undefined ? isEventTable(table.names, table.rows) || base.byValue && eventsByValue(table, rolesOf(table)) ? rolesOf(table) : null : own;
    const index = own ? table.names.indexOf(own[at]) : sameValues(base, table, at);
    if (index < 0 || base.keys.includes(keys[index])) return null;
    if (at === 0 && describesTheOther(base, table)) return null;
    if (at === 2 && renamed.length === 1 && renamed[0][1] === base.roles[1] && otherStepsOf(base, table, own?.[1] ?? renamed[0][0])) return null;
    renamed.push([table.names[index], role]);
    keys[index] = key;
  }
  const shared = keys.filter((key) => base.keys.includes(key)).length;
  // Round LM-C220: "Wer" on two sheets and "Bearbeiter" on the third: who did it, in one column.
  const doer = whoColumn(base), theirs = doer && !keys.includes(base.keys[base.names.indexOf(doer)]) ? whoColumn(table) : undefined, who = theirs === undefined ? -1 : table.names.indexOf(theirs);
  if (who >= 0 && !base.keys.includes(keys[who])) { renamed.push([theirs!, doer!]); keys[who] = base.keys[base.names.indexOf(doer!)]; }
  return shared >= Math.min(base.keys.length, keys.length) * (base.byValue ? NEARLY_ALL : 0.5) ? { keys, renamed } : null;
}

export const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export interface UnionPlan {
  /** The tables that are parts of one export: for each column of the one header, where it stands in theirs (-1: nowhere). */
  members: Array<{ index: number; keys: string[]; from: number[] }>;
  names: string[];
  keys: string[];
  /** Columns every part has. */
  common: number[];
  delimiter: string;
  note: UnionNote;
  /** Round LM-C226: the column of the step, and what is added to the steps of a table (by its index), where two name them alike. */
  apart?: { step: number; endings: ReadonlyMap<number, string> };
}

const shapeOf = (value: string) => value.trim().replace(/\p{L}+/gu, "a").replace(/\d+/g, (digits) => digits.length === 4 ? "4" : "1");
const COMMA_NUMBER = /^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/, POINT_NUMBER = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d+$/, SLASHED = /^\s*(\d{1,2})[-/](\d{1,2})[-/]\d{2,4}\b/;
const most = (values: readonly string[], test: (value: string) => boolean) => values.length > 0 && values.filter(test).length >= values.length * 0.9;
/** "3/7/2025": the day first, the month first, or not told by these dates. */
function dayOrder(values: readonly string[]): "day" | "month" | null {
  let day = 0, month = 0;
  for (const value of values) { const found = SLASHED.exec(value); if (found && Number(found[1]) > 12) day++; else if (found && Number(found[2]) > 12) month++; }
  return day > month ? "day" : month > day ? "month" : null;
}
type Writing = { kind: "date"; order: "day" | "month" | null } | { kind: "amount" };
/** The columns of the one header that the parts write in different ways, and as what each is written alike. */
function writings(samples: readonly Sample[], plan: UnionPlan): Map<number, Writing> {
  const found = new Map<number, Writing>();
  plan.names.forEach((_, at) => {
    const cells = plan.members.map(({ index, from }) => from[at] < 0 ? [] : samples[index].rows.slice(0, 500).map((row) => (row[from[at]] ?? "").trim()).filter(Boolean)).filter((values) => values.length > 0);
    if (cells.length < 2) return;
    if (cells.every((values) => most(values, looksLikeDate))) {
      const shapes = cells.map((values) => new Set(values.map(shapeOf)));
      if (shapes.every((shape) => [...shape].some((one) => shapes[0].has(one)))) return;
      const orders = new Set(cells.map(dayOrder).filter((order) => order !== null));
      // One time that does not read (an offset, which the others lack) leaves the column as it is.
      if (cells.every((values) => values.every((value) => looseTimeText(value, true) ?? looseTimeText(value, false)))) found.set(at, { kind: "date", order: orders.size === 1 ? [...orders][0] : null });
    } else if (cells.some((values) => values.some((value) => COMMA_NUMBER.test(value))) && cells.some((values) => values.some((value) => POINT_NUMBER.test(value)))
      && cells.every((values) => most(values, (value) => COMMA_NUMBER.test(value) || /^[+-]?\d+$/.test(value)) || most(values, (value) => POINT_NUMBER.test(value) || /^[+-]?\d+$/.test(value)))) found.set(at, { kind: "amount" });
  });
  return found;
}

/** The parts that share one header already, as such a plan. */
function samePlan(samples: readonly Sample[]): UnionPlan | null {
  const { names, delimiter } = samples[0], header = names.join("\n") + delimiter;
  if (samples.some((sample) => sample.names.join("\n") + sample.delimiter !== header)) return null;
  const keys = keysOf(names), all = names.map((_, at) => at);
  return { members: samples.map((_, index) => ({ index, keys, from: all })), names: [...names], keys, common: all, delimiter, note: { partly: [], renamed: [], written: [], files: samples.length } };
}

/** How the tables that are parts of one export go under one header (one part's names, then the columns only others have); null where none are, or their headers are the same. */
export function unionPlan(samples: readonly Sample[], titles: readonly string[]): UnionPlan | null {
  const headers = samples.map(({ names, delimiter }) => names.join("\n") + delimiter), calls = callsOf(samples.map(({ names }, index) => ({ name: titles[index], names })));
  const table = (index: number) => ({ name: titles[index], called: calls[index] });
  // The part the others are read by: an event table, the one whose header most files share.
  const candidates = samples.flatMap((sample, index) => {
    if (headers.indexOf(headers[index]) !== index) return [];
    const roles = rolesOf(sample), byValue = !isEventTable(sample.names, sample.rows);
    return roles && (!byValue || eventsByValue(sample, roles)) ? [{ index, roles, byValue, names: sample.names, rows: sample.rows, keys: keysOf(sample.names), alike: headers.filter((header) => header === headers[index]).length }] : [];
  }).sort((a, b) => b.alike - a.alike || Number(a.byValue) - Number(b.byValue));
  for (const base of candidates) {
    const parts = samples.flatMap((sample, index) => { const read = headers[index] === headers[base.index] ? { keys: base.keys, renamed: [] } : namesRowsOf(sample, samples[base.index], table(base.index)) || namesRowsOf(samples[base.index], sample, table(index)) ? null : namesIn(base, sample); return read ? [{ index, ...read }] : []; });
    if (new Set(parts.map(({ index }) => headers[index])).size < 2) continue;
    const names = [...base.names], keys = [...base.keys];
    for (const part of parts) part.keys.forEach((key, at) => { if (!keys.includes(key)) { keys.push(key); names.push(samples[part.index].names[at]); } });
    const common = keys.flatMap((key, at) => parts.every((part) => part.keys.includes(key)) ? [at] : []);
    const partly = keys.flatMap((key, at) => common.includes(at) ? [] : [{ column: names[at], files: parts.filter((part) => part.keys.includes(key)).map((part) => titles[part.index]) }]);
    const renamed = parts.flatMap((part) => part.renamed.map(([column, as]) => ({ column, as, file: titles[part.index] })));
    const plan: UnionPlan = { members: parts.map(({ index, keys: own }) => ({ index, keys: own, from: keys.map((key) => own.indexOf(key)) })), names, keys, common, delimiter: samples[base.index].delimiter, note: { partly, renamed, written: [], files: parts.length } };
    if (!renamed.some(({ as }) => as === base.roles[1])) return plan;
    const endings = stepsApart(samples, plan, base.roles.map((role) => names.indexOf(role)), titles);
    return endings.size ? { ...plan, apart: { step: names.indexOf(base.roles[1]), endings }, note: { ...plan.note, apart: [...endings.values()] } } : plan;
  }
  return null;
}
/** Whether a log over the parts has something to say about their columns. */
export const unionTells = ({ partly, renamed, written }: UnionNote): boolean => partly.length > 0 || renamed.length > 0 || written.length > 0;

/** The files with those that are parts of one export written under one header, and what differed; null where there is nothing to do. */
export async function underOneHeader(given: readonly File[], opened: readonly File[], signal?: AbortSignal): Promise<{ files: File[]; note: UnionNote } | null> {
  const headed: File[] = [], samples: Sample[] = [];
  for (const [index, file] of opened.entries()) {
    headed.push(await headedTable(file));
    samples.push(await tableSample(given[index].name.replace(/\.gz$/i, ""), headed[index]));
    signal?.throwIfAborted();
  }
  const united = unionPlan(samples, given.map((file) => file.name)), plan = united ?? samePlan(samples);
  if (!plan) return null;
  const alike = writings(samples, plan);
  if (!united && !alike.size) return null;
  plan.note.written = [...alike.keys()].map((at) => plan.names[at]);
  const files = [...opened], sets: string[] = [];
  for (const { index, keys, from } of plan.members) {
    const set = from.join();
    if (!sets.includes(set)) sets.push(set);
    const written = await rewritten(headed[index], samples[index].delimiter, keys.length, from, plan, alike, signal, plan.apart?.endings.get(index));
    parts.set(written, { set: sets.indexOf(set), common: plan.common, delimiter: plan.delimiter, lacks: new Set(from.flatMap((place, at) => place < 0 ? [at] : [])) });
    if (!mendedNote(written)) keepMended(opened[index], written);
    files[index] = written;
  }
  return { files, note: plan.note };
}

async function rewritten(file: File, own: string, width: number, from: readonly number[], plan: UnionPlan, alike: ReadonlyMap<number, Writing>, signal?: AbortSignal, ending?: string): Promise<File> {
  const { names, delimiter } = plan, out: string[] = [];
  let lines = [names.map((name) => cell(name, delimiter)).join(delimiter)];
  const records = csvRecords(await file.text(), false, Infinity), convert = new Map<number, (value: string) => string>();
  for (const [at, writing] of alike) {
    if (from[at] < 0) continue;
    if (writing.kind === "amount") { convert.set(at, (value) => COMMA_NUMBER.test(value.trim()) ? plainAmount(value, "comma") : value.trim().replace(/,/g, "")); continue; }
    const dayFirst = (dayOrder(records.slice(1).map((record) => csvHeaderNames(record, own)[from[at]] ?? "")) ?? writing.order) === "day";
    convert.set(at, (value) => looseTimeText(value, dayFirst) ?? value);
  }
  const written = (value: string, at: number) => cell(ending && at === plan.apart!.step && value.trim() ? stepApart(value, ending) : value && convert.get(at)?.(value) || value, delimiter);
  for (let at = 1; at < records.length; at++) {
    if (at % 20_000 === 0) { await nextTurn(); signal?.throwIfAborted(); out.push(lines.join("\n"), "\n"); lines = []; }
    const values = csvHeaderNames(records[at], own);
    if (values.length > width && values.slice(width).some((value) => value.trim()) && !mendedNote(file)) {
      // A row with a value too many is put right first: its values would land in other columns.
      const mended = await mendedTable(file, undefined, signal);
      if (mended) { const read = await rewritten(mended, own, width, from, plan, alike, signal, ending); keepMended(mended, read); return read; }
    }
    lines.push(from.map((index, to) => index < 0 ? "" : written(values[index] ?? "", to)).join(delimiter));
  }
  out.push(lines.join("\n"), "\n");
  return new File(out, file.name, { type: file.type, lastModified: file.lastModified });
}

/** "comp2" of failures.csv, where maint.csv has a "comp2" too. */
export const stepApart = (step: string, ending: string): string => `${step.trim()} (${ending})`;
/** The share of a table's rows, at least, that another table must hold for it to be a part of that one. */
const HELD_ROWS = 0.6;
/** And that share of the other's rows, at most, that the first holds in the time they both cover. */
const HOLDS_BACK = 0.5;
/**
 * Round LM-C226: a machine's failures ("failure": "comp2") beside its maintenance ("comp": "comp2"), each repair after a failure in
 * both at the same moment. Read as parts of one export each failure was a row held twice and kept once: none was left in the
 * log. Two exports whose periods overlap hold each other's rows of that time; here one holds the other's, and many more.
 * For each part the ending its steps get ("failures"), or undefined.
 */
function stepsApart(samples: readonly Sample[], plan: UnionPlan, [id, step, time]: readonly number[], titles: readonly string[]): Map<number, string> {
  const found = new Map<number, string>();
  const read = plan.members.map(({ index, from }) => {
    const { names, rows } = samples[index], all = rows.map((row) => ({ key: [id, step, time].map((at) => (row[from[at]] ?? "").trim()).join("\u0000"), time: changeTime((row[from[time]] ?? "").trim()) })).filter((row) => Number.isFinite(row.time));
    const times = all.map((row) => row.time), edge = (pick: (a: number, b: number) => number) => times.reduce((a, b) => pick(a, b), times[0]);
    return { index, heading: names[from[step]] ?? "", all, keys: new Set(all.map(({ key }) => key)), from: edge(Math.min), to: edge(Math.max) };
  });
  const called = ownParts(titles.map((title) => title.replace(/^“|”$/g, "")));
  for (const fewer of read) for (const more of read) {
    if (fewer === more || plain(fewer.heading) === plain(more.heading) || fewer.all.length < 5 || !more.all.length) continue;
    const from = Math.max(fewer.from, more.from), to = Math.min(fewer.to, more.to), both = (rows: typeof fewer.all) => rows.filter((row) => row.time >= from && row.time <= to);
    const few = both(fewer.all), many = both(more.all);
    if (few.length < 5 || few.filter(({ key }) => more.keys.has(key)).length < HELD_ROWS * few.length || many.filter(({ key }) => fewer.keys.has(key)).length > HOLDS_BACK * many.length) continue;
    for (const { index } of [fewer, more]) found.set(index, called[index].toLowerCase());
  }
  return new Set(found.values()).size === found.size ? found : new Map();
}

const listed = (names: readonly string[], most: number) => names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", ");
/** "“Channel” is only in orders_03.csv, and empty for the rows of the others." */
export function unionText({ partly, renamed, written, files, kept, apart }: UnionNote, unit = "files"): string {
  // Columns the same files have stand in one sentence.
  const groups = new Map<string, { columns: string[]; files: string[] }>();
  for (const { column, files: having } of partly) {
    const key = having.join("\n"), group = groups.get(key) ?? { columns: [], files: having };
    group.columns.push(`“${column}”`);
    groups.set(key, group);
  }
  const sentences = [...groups.values()].slice(0, 4).map(({ columns, files: having }) =>
    `${listed(columns, 5)} ${columns.length === 1 ? "is" : "are"} only in ${having.length > 3 ? `${having.length} of the ${files} ${unit}` : listed(having, 3)}.`);
  if (groups.size > 4) sentences.push(`${groups.size - 4} more groups of columns are in some of the ${unit} only.`);
  if (partly.length) sentences.push(`${partly.length === 1 ? "It is" : "They are"} empty in the rows of the other ${unit}${kept ? ", but for the cases that are in both" : ""}.`);
  for (const { column, as, file } of renamed.slice(0, 3)) sentences.push(`“${column}” in ${file} is read as “${as}”.`);
  if (renamed.length > 3) sentences.push(`${renamed.length - 3} more columns are read under the name another has for them.`);
  if (apart?.length) sentences.push(`${listed(apart.map((name) => `“${name}”`), 3)} name some steps alike, so each step of theirs says in brackets which of them it is from.`);
  if (written.length) sentences.push(`${listed(written.map((name) => `“${name}”`), 4)} ${written.length === 1 ? "is" : "are"} not written alike in all ${unit}, and ${written.length === 1 ? "was" : "were"} read as each writes ${written.length === 1 ? "it" : "them"}.`);
  return sentences.join(" ");
}
