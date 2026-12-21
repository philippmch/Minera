// Round LM-C59: a table with one row per case and a date for each milestone.
//
// Many logs start as a tracker rather than an event log: a Jira or
// ServiceNow issue export ("Issue key, Status, Created, Updated, Resolved,
// Due Date"), an order list ("Order ID, Order Date, Ship Date, Delivery
// Date, Invoice Date"), a spreadsheet kept by hand. Opened as it came, each
// row was one case of a single event (its "Status" at its "Created" time):
// no map, no durations. The column picker now sees such a table (a case id
// that never repeats, two date columns or more) and reads each date filled
// in as a step named after its column, at that date: "Created", then
// "Resolved". A date that is no step (when the issue was last updated or
// viewed, a planned or due date) stays a column of its own, so Cases by
// attribute can still tell met from missed due dates.

import { csvHeaderNames, csvRecords, suggestCsvColumns } from "./app-logic";
import { changeTime, slashDatesDayFirst } from "./csv-activity-join";
import { looksLikeDate, plannedColumnName } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { areDatedNotes, datedNotes, type DatedNote } from "./csv-notes";

/** The picker's Activity and Timestamp choices for "each date column is a step" (never a column's name). */
export const MILESTONE_ACTIVITY = "\u0000steps from date columns";
export const MILESTONE_TIME = "\u0000date of each step";

export interface MilestoneDate {
  name: string;
  /** Sampled rows with a date in it. */
  filled: number;
  /** Read as a step at first; otherwise why not ("plan": a planned or due date, "last": a last update or view, "notes": dated entries). */
  step: boolean;
  why?: "plan" | "last" | "system" | "notes";
  /** Round LM-C61: the column holds dated entries ("date;author;text", Jira's comments), each of them a step. */
  notes?: boolean;
}

export interface MilestoneColumns {
  /** The case column: an id that never repeats (null: a table whose case repeats, its date columns offered as steps). */
  caseColumn: string | null;
  /** The date columns, in file order. */
  dates: MilestoneDate[];
  /** Whether dates written with slashes read day first ("18/02/2025"). */
  dayFirst: boolean;
}

/** An id's name ("Issue key", "Order ID", "Ticket", "Auftragsnr", "Case"). */
const ID_NAME = /case|fall|vorgang|akte|order|auftrag|ticket|incident|issue|request|instance|dossier|zaak|caso|(^|[^a-z])(id|nr|no|key|ref|number|nummer)([^a-z]|$)/;
/** A kind of row, not an id ("Issue Type", "Order status", "Ticket category"). */
const KIND_NAME = /type|status|state|category|kind|class|priority|art$|typ$|kategorie/;
/** A date that says when anything about the row last changed, or was looked at: no step of the process. */
const LAST_NAME = /updated|modified|last|changed|edited|viewed|touched|geandert|aktualisiert|letzte|gewijzigd|modifie/;

/** Round LM-C60: a date the system keeps of the record ("sys_created_on", "_created_at" of a database table). */
const SYSTEM_NAME = /^(sys[_ ]|_)|^(record|row|etl|load|insert|import)(ed)?[_ ]/;

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The sampled rows' date columns (each filled on a fifth of the rows at least) and id-like columns. */
function sampledColumns(names: readonly string[], rows: readonly string[][]) {
  const valuesOf = (index: number) => rows.map((row) => (row[index] ?? "").trim()).filter((value) => value !== "");
  const dates: MilestoneDate[] = [];
  const ids: Array<{ name: string; unique: boolean; distinct: number; filled: number }> = [];
  names.forEach((name, index) => {
    const values = valuesOf(index);
    if (!values.length) return;
    if (values.filter(looksLikeDate).length >= values.length * 0.8) {
      if (values.length >= rows.length * 0.2) {
        // Round LM-C60: a record's system dates ("sys_created_on" beside ServiceNow's "opened_at") are no step either.
        const why = plannedColumnName(name) ? "plan" as const : LAST_NAME.test(plain(name)) ? "last" as const : SYSTEM_NAME.test(plain(name)) ? "system" as const : undefined;
        dates.push({ name, filled: values.length, step: !why, ...(why ? { why } : {}) });
      }
      return;
    }
    if (areDatedNotes(values)) { dates.push({ name, filled: values.length, step: false, why: "notes", notes: true }); return; }
    if (ID_NAME.test(plain(name)) && !KIND_NAME.test(plain(name))) ids.push({ name, unique: new Set(values).size === values.length, distinct: new Set(values).size, filled: values.length });
  });
  const dayFirst = slashDatesDayFirst(dates.flatMap((date) => {
    const values = valuesOf(names.indexOf(date.name));
    return date.notes ? values.flatMap((value) => datedNotes(value).map((note) => note.date)) : values;
  }));
  return { dates, ids, dayFirst };
}

/**
 * Round LM-C59: the date columns of any table with two that could be steps (an order line's "Created on",
 * "Ship date", "Billing date"), offered as steps; `caseColumn` null: the table is not one row per case.
 */
export function dateStepColumns(names: readonly string[], rows: readonly string[][]): MilestoneColumns | null {
  if (!rows.length || names.length < 3) return null;
  const { dates, dayFirst } = sampledColumns(names, rows);
  return dates.filter((date) => date.step).length >= 2 ? { caseColumn: null, dates, dayFirst } : null;
}

/**
 * Round LM-C59: whether the sampled rows are a table of one row per case with dates of its milestones: a column named
 * like an id whose values never repeat (no other id-like column repeating, as an event log's case does), and two
 * date columns or more, each filled on a fifth of the rows at least. Null otherwise.
 */
export function milestoneColumns(names: readonly string[], rows: readonly string[][]): MilestoneColumns | null {
  if (rows.length < 3 || names.length < 3) return null;
  const { dates, ids, dayFirst } = sampledColumns(names, rows);
  // Two steps a case at least: a single date and a due date make no process.
  if (dates.filter((date) => date.step).length < 2) {
    // Round LM-C61: unless each case's dated entries (its comments) follow the one date (issues still open).
    const notes = dates.filter((date) => date.notes);
    if (!notes.length || !dates.some((date) => date.step)) return null;
    for (const date of notes) { date.step = true; delete date.why; }
  }
  // A column named as the activity ("Activity", "Event", "Task") is an event log's.
  const suggested = suggestCsvColumns(names);
  if (suggested.activityColumn) return null;
  // An id column repeating (a customer's id beside an order's) does not rule out a table of orders; one whose repeats
  // come in runs, the events of one case together, does.
  const runs = (name: string) => {
    const index = names.indexOf(name);
    let count = 0;
    for (let row = 1; row < rows.length; row++) if ((rows[row][index] ?? "").trim() && rows[row][index] === rows[row - 1][index]) count++;
    return count;
  };
  if (ids.some((id) => !id.unique && runs(id.name) >= (id.filled - id.distinct) * 0.5)) return null;
  // The case column named as such ("Case ID", "Order ID") must not repeat: an event log sorted by time has an event's
  // own id beside its case's.
  const named = suggested.caseColumn;
  if (named !== undefined && ids.some((id) => id.name === named && !id.unique)) return null;
  const unique = ids.filter((id) => id.unique && id.filled >= rows.length * 0.95);
  const caseColumn = unique.find((id) => id.name === named) ?? unique[0];
  if (!caseColumn) return null;
  return { caseColumn: caseColumn.name, dates, dayFirst };
}

/** The words of a column's name: "sys_created_on" -> sys, created, on; "CreatedDate" -> created, date; "Ship Date" -> ship, date. */
const nameWords = (name: string): string[] => name.replace(/([a-z\u00e0-\u00ff])([A-Z])/g, "$1 $2").split(/[\s_\-.]+/).map(plain).filter(Boolean);
/** The words that only say the column holds a date or a time ("_at", "Date", "am", "Datum"), and system prefixes. */
const DATE_WORD = /^(at|on|date|dt|time|ts|timestamp|datetime|datum|am|um|zeit|zeitpunkt|le|fecha|data)$/;
const PREFIX_WORD = /^(sys|u|x)$/;
/** A step column's stem: its words without the ones saying it is a date ("opened_at" -> "opened", "Approval Date" -> "approval"). */
function stepStem(name: string): string {
  const words = nameWords(name);
  while (words.length > 1 && PREFIX_WORD.test(words[0])) words.shift();
  while (words.length > 1 && DATE_WORD.test(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/**
 * Round LM-C60: a step's name from its column's: a name written for a program ("opened_at", "sys_created_on",
 * "CreatedDate", "resolved_date") reads as a word ("Opened", "Created", "Resolved"); a name written with spaces
 * ("Ship Date", "Approval Date") is kept as the table wrote it.
 */
export function stepNameOf(name: string): string {
  const trimmed = name.trim();
  if (/\s/.test(trimmed) || !/[_a-z]/.test(trimmed)) return trimmed;
  if (!/_|[a-z][A-Z]/.test(trimmed) && trimmed !== trimmed.toLowerCase()) return trimmed;
  const stem = stepStem(trimmed);
  if (!stem || DATE_WORD.test(stem)) return trimmed;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/** The step names of the step columns: each column's own name made readable, where that is unique. */
export function stepNames(steps: readonly string[]): string[] {
  const named = steps.map(stepNameOf);
  return named.map((name, index) => named.indexOf(name) === named.lastIndexOf(name) && !steps.some((other, at) => at !== index && other === name) ? name : steps[index]);
}

/** Who opened or created a case ("Reporter", "Creator", "Ersteller"): the person of its first step. */
const OPENER_STEM = /^(created?|opened?|raised|submitted|reported|logged|erstellt|angelegt|eroffnet|gemeldet)$/;
const OPENER_NAME = /^(creator|reporter|requester|submitter|ersteller|erfasser|melder|angelegt von|erstellt von)$/;
/** Two stems for the same act: "approval" and "approved", "ship" and "shipped", "freigabe" and "freigegeben". */
function sameAct(a: string, b: string): boolean {
  if (a === b) return true;
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  return common >= 4 && common >= Math.min(a.length, b.length) - 3 && !a.slice(common).includes(" ") && !b.slice(common).includes(" ");
}

/**
 * Round LM-C60: the column holding who did each step, where the table has one: "opened_by" for "opened_at",
 * "Resolved By" for "Resolved", "Approved by" for "Approval Date", "Freigegeben von" for "Freigabe am"; for the step
 * that opens a case ("Created", "opened_at") also "Creator" or "Reporter". Null for a step with none.
 */
export function stepByColumns(names: readonly string[], rows: readonly string[][], steps: readonly string[], skip: readonly string[] = []): Array<string | null> {
  const dated = new Set(names.filter((_, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    return values.length > 0 && values.filter(looksLikeDate).length >= values.length * 0.8;
  }));
  const notes = new Set(names.filter((_, index) => areDatedNotes(rows.map((row) => (row[index] ?? "").trim()).filter(Boolean))));
  const filled = (name: string) => rows.some((row) => (row[names.indexOf(name)] ?? "").trim() !== "");
  const people = names.filter((name) => !dated.has(name) && !notes.has(name) && !steps.includes(name) && !skip.includes(name) && filled(name));
  const byStem = new Map<string, string>();
  for (const name of people) {
    const words = nameWords(name);
    if (words.length > 1 && words[words.length - 1] === "id" && words[words.length - 2] === "by") words.pop();
    if (words.length < 2 || !/^(by|von|door|par|por)$/.test(words[words.length - 1])) continue;
    const stem = words.slice(0, -1).filter((word, at) => !(at === 0 && PREFIX_WORD.test(word))).join(" ");
    if (stem && !byStem.has(stem)) byStem.set(stem, name);
  }
  const taken = new Set<string>();
  return steps.map((step) => {
    // Round LM-C61: a dated entry names its author itself.
    if (notes.has(step)) return step;
    const stem = stepStem(step);
    const own = [...byStem].find(([by]) => sameAct(by, stem))?.[1];
    const opener = OPENER_STEM.test(stem) ? people.find((name) => OPENER_NAME.test(nameWords(name).join(" "))) : undefined;
    const found = own ?? opener ?? null;
    if (found === null || taken.has(found)) return null;
    taken.add(found);
    return found;
  });
}

/** How the table is read: the case column, the date columns read as steps, and the new columns' names. */
export interface MilestonePlan {
  caseColumn: string;
  steps: string[];
  dayFirst: boolean;
  /** The step and its time in the rewritten file ("Activity", "Timestamp" when the table has neither). */
  stepName: string;
  timeName: string;
  /** Round LM-C60: each step's name in the log ("Opened" for "opened_at"), in the order of `steps`. */
  names?: string[];
  /**
   * Round LM-C60: the column holding who did each step (null: the resource picked), in the order of `steps`; round
   * LM-C61: the step's own column, the author of each of its dated entries.
   */
  by?: Array<string | null>;
  /** Round LM-C60: with `by`, the resource picked for the other steps, and the new column of each step's resource. */
  resourceColumn?: string;
  resourceName?: string;
}

/** A column name the table does not have yet, from the candidates. */
const freeName = (names: readonly string[], candidates: readonly string[]): string => {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  const found = candidates.find((candidate) => !taken.has(candidate.toLowerCase()));
  if (found) return found;
  let index = 2;
  while (taken.has(`${candidates[0].toLowerCase()} ${index}`)) index++;
  return `${candidates[0]} ${index}`;
};

/** The plan for the picked step columns, and the case column picked. */
export function milestonePlan(names: readonly string[], columns: MilestoneColumns, steps: readonly string[], caseColumn = columns.caseColumn ?? "",
  /** Round LM-C60: who did each picked step (by its column's name), and the resource picked for the others. */
  stepBy?: Readonly<Record<string, string>>, resourceColumn?: string): MilestonePlan {
  const stepName = freeName(names, ["Activity", "Step", "Milestone"]);
  const timeName = freeName([...names, stepName], ["Timestamp", "Step time", "Milestone date"]);
  const ordered = names.filter((name) => steps.includes(name));
  const by = ordered.map((step) => stepBy?.[step] && names.includes(stepBy[step]) ? stepBy[step] : null);
  const own = by.some((column) => column !== null)
    ? { by, resourceName: freeName([...names, stepName, timeName], ["Resource", "Step by", "Done by"]), ...(resourceColumn && names.includes(resourceColumn) ? { resourceColumn } : {}) } : {};
  return { caseColumn, steps: ordered, dayFirst: columns.dayFirst, stepName, timeName, names: stepNames(ordered), ...own };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * Round LM-C59: the CSV text as one row per step: each row of the table once for every step column it has a date in,
 * the column's name as the step and the date as its time, in time order (a tie, or a date that does not read, in the
 * columns' order); the step columns left out, the others kept on every step of the case.
 */
export function withMilestoneSteps(text: string, delimiter: string, plan: MilestonePlan,
  /** The steps already written for each case ("case\0step\0date"): a case of several rows (an order's lines) gets each step at each date once. */
  seen = new Set<string>()): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const stepAt = plan.steps.map((name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`The file has no "${name}" column.`);
    return index;
  });
  const caseAt = header.indexOf(plan.caseColumn);
  const skipped = new Set(stepAt);
  const kept = header.map((_, index) => index).filter((index) => !skipped.has(index));
  const byAt = plan.by && plan.resourceName ? plan.by.map((name) => name === null ? -1 : header.indexOf(name)) : null;
  const otherAt = plan.resourceColumn ? header.indexOf(plan.resourceColumn) : -1;
  const lines = [[...kept.map((index) => header[index]), plan.stepName, plan.timeName, ...(byAt ? [plan.resourceName!] : [])].map((value) => cell(value, delimiter)).join(delimiter)];
  const named = plan.names ?? plan.steps;
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    const rest = kept.map((column) => cell(values[column] ?? "", delimiter)).join(delimiter);
    const filled = stepAt.flatMap((column, order): Array<{ order: number; text: string; note?: DatedNote }> => {
      const text = (values[column] ?? "").trim();
      if (text === "") return [];
      // Round LM-C61: a cell of dated entries ("05/Mar/25 3:15 PM;ana;…") is a step for each, at its own time.
      const notes = datedNotes(text);
      return notes.length ? notes.map((note) => ({ order, text: note.date, note })) : [{ order, text }];
    });
    const times = filled.map((item) => changeTime(item.text, plan.dayFirst));
    const ordered = times.every(Number.isFinite)
      ? filled.map((item, at) => ({ ...item, time: times[at] })).sort((a, b) => a.time - b.time || a.order - b.order)
      : filled;
    const id = caseAt >= 0 ? (values[caseAt] ?? "").trim() : "";
    for (const item of ordered) {
      const key = `${id}\u0000${item.order}\u0000${item.text}${item.note ? `\u0000${item.note.who}\u0000${item.note.text}` : ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Round LM-C60: who did the step, from its own column ("opened_by"); a step without one, the resource picked.
      const from = byAt ? byAt[item.order] : -1;
      const who = !byAt ? null : from >= 0 && from === stepAt[item.order] ? item.note?.who ?? "" : (values[from >= 0 ? from : otherAt] ?? "").trim();
      lines.push(`${rest}${kept.length ? delimiter : ""}${cell(named[item.order], delimiter)}${delimiter}${cell(item.text, delimiter)}${who === null ? "" : `${delimiter}${cell(who, delimiter)}`}`);
    }
  }
  return lines.join("\n") + "\n";
}

/** The file as one row per step (see withMilestoneSteps), rewritten in pieces. */
export function fileWithMilestoneSteps(file: File, delimiter: string, plan: MilestonePlan): Promise<File> {
  const seen = new Set<string>();
  return fileRewrittenInPieces(file, (text) => withMilestoneSteps(text, delimiter, plan, seen));
}

/** What the picker says of the table read as steps. */
export function milestoneText(columns: MilestoneColumns, steps: readonly string[],
  /** Round LM-C60: the column holding who did each step, and the resource picked for the others. */
  stepBy: Readonly<Record<string, string>> = {}, resource?: string): string {
  const quoted = (items: readonly string[]) => items.map((name) => `“${name}”`).join(", ");
  const named = stepNames(steps);
  const listed = named.some((name, index) => name !== steps[index])
    ? named.map((name, index) => name === steps[index] ? `“${name}”` : `“${name}” from “${steps[index]}”`).join(", ") : quoted(steps);
  const noted = steps.filter((step) => columns.dates.some((date) => date.notes && date.name === step));
  const own = steps.map((step, index) => !stepBy[step] ? "" : stepBy[step] === step ? `each “${named[index]}” by its author` : `“${named[index]}” by “${stepBy[step]}”`).filter(Boolean);
  const others = steps.filter((step) => !stepBy[step]).length;
  const notesText = noted.length ? ` Each entry of ${quoted(noted)} (date, author and text) is a step of its own.` : "";
  const byText = notesText + (own.length ? ` Each step's resource from its own column: ${own.join(", ")}${others && resource ? `; the other${others === 1 ? "" : "s"} by “${resource}”` : ""}.` : "");
  const left = columns.dates.filter((date) => !steps.includes(date.name));
  const plans = left.filter((date) => date.why === "plan").map((date) => date.name);
  const last = left.filter((date) => date.why === "last").map((date) => date.name);
  const system = left.filter((date) => date.why === "system").map((date) => date.name);
  const entries = left.filter((date) => date.why === "notes").map((date) => date.name);
  const other = left.filter((date) => !date.why && !date.notes).map((date) => date.name);
  const kept = [
    ...(last.length ? [`${quoted(last)} (when the row last changed, no step)`] : []),
    ...(plans.length ? [`${quoted(plans)} (a plan or due date)`] : []),
    ...(system.length ? [`${quoted(system)} (the record's own dates, no step)`] : []),
    ...(entries.length ? [`${quoted(entries)} (dated entries: tick to read each as a step by its author)`] : []),
    ...(other.length ? [quoted(other)] : []),
  ];
  if (columns.caseColumn === null) return `Each date filled in is read as a step named after its column, at that date (${listed}), in time order; a step at the same date in another row of the same case is read once.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  return `One row per case (${columns.caseColumn}): each date filled in is read as a step named after its column, at that date (${listed}), in time order.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
}
