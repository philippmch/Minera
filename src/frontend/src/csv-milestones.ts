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

/** The picker's Activity and Timestamp choices for "each date column is a step" (never a column's name). */
export const MILESTONE_ACTIVITY = "\u0000steps from date columns";
export const MILESTONE_TIME = "\u0000date of each step";

export interface MilestoneDate {
  name: string;
  /** Sampled rows with a date in it. */
  filled: number;
  /** Read as a step at first; otherwise why not ("plan": a planned or due date, "last": a last update or view). */
  step: boolean;
  why?: "plan" | "last";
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
        const why = plannedColumnName(name) ? "plan" as const : LAST_NAME.test(plain(name)) ? "last" as const : undefined;
        dates.push({ name, filled: values.length, step: !why, ...(why ? { why } : {}) });
      }
      return;
    }
    if (ID_NAME.test(plain(name)) && !KIND_NAME.test(plain(name))) ids.push({ name, unique: new Set(values).size === values.length, distinct: new Set(values).size, filled: values.length });
  });
  const dayFirst = slashDatesDayFirst(dates.flatMap((date) => valuesOf(names.indexOf(date.name))));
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
  if (dates.filter((date) => date.step).length < 2) return null;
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

/** How the table is read: the case column, the date columns read as steps, and the new columns' names. */
export interface MilestonePlan {
  caseColumn: string;
  steps: string[];
  dayFirst: boolean;
  /** The step and its time in the rewritten file ("Activity", "Timestamp" when the table has neither). */
  stepName: string;
  timeName: string;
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
export function milestonePlan(names: readonly string[], columns: MilestoneColumns, steps: readonly string[], caseColumn = columns.caseColumn ?? ""): MilestonePlan {
  const stepName = freeName(names, ["Activity", "Step", "Milestone"]);
  const timeName = freeName([...names, stepName], ["Timestamp", "Step time", "Milestone date"]);
  return { caseColumn, steps: names.filter((name) => steps.includes(name)), dayFirst: columns.dayFirst, stepName, timeName };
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
  const lines = [[...kept.map((index) => header[index]), plan.stepName, plan.timeName].map((value) => cell(value, delimiter)).join(delimiter)];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    const rest = kept.map((column) => cell(values[column] ?? "", delimiter)).join(delimiter);
    const filled = stepAt.map((column, order) => ({ order, text: (values[column] ?? "").trim() })).filter((item) => item.text !== "");
    const times = filled.map((item) => changeTime(item.text, plan.dayFirst));
    const ordered = times.every(Number.isFinite)
      ? filled.map((item, at) => ({ ...item, time: times[at] })).sort((a, b) => a.time - b.time || a.order - b.order)
      : filled;
    const id = caseAt >= 0 ? (values[caseAt] ?? "").trim() : "";
    for (const item of ordered) {
      const key = `${id}\u0000${item.order}\u0000${item.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`${rest}${kept.length ? delimiter : ""}${cell(plan.steps[item.order], delimiter)}${delimiter}${cell(item.text, delimiter)}`);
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
export function milestoneText(columns: MilestoneColumns, steps: readonly string[]): string {
  const quoted = (items: readonly string[]) => items.map((name) => `“${name}”`).join(", ");
  const left = columns.dates.filter((date) => !steps.includes(date.name));
  const plans = left.filter((date) => date.why === "plan").map((date) => date.name);
  const last = left.filter((date) => date.why === "last").map((date) => date.name);
  const other = left.filter((date) => !date.why).map((date) => date.name);
  const kept = [
    ...(last.length ? [`${quoted(last)} (when the row last changed, no step)`] : []),
    ...(plans.length ? [`${quoted(plans)} (a plan or due date)`] : []),
    ...(other.length ? [quoted(other)] : []),
  ];
  if (columns.caseColumn === null) return `Each date filled in is read as a step named after its column, at that date (${quoted(steps)}), in time order; a step at the same date in another row of the same case is read once.${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  return `One row per case (${columns.caseColumn}): each date filled in is read as a step named after its column, at that date (${quoted(steps)}), in time order.${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
}
