// Round LM-C57: the activity from two columns, and change histories.
//
// A ticket system's change history (Jira's changelog, a ServiceNow audit
// table, SAP's change documents) writes one row per field changed: the issue,
// who changed it, when, the field, its old value and its new one. Opened as
// it came, the importer took the old value ("From") for the activity, and the
// map showed "Open", "Medium", "In Progress" mixed, each one step behind. The
// column picker now sees such a file (a column naming fields beside one of
// new values), takes the field and its new value together as the activity,
// and offers to read the changes of one field only (status, when there is
// one): its new values are then the steps ("Open", "In Progress", "Done").
// Any log can also take its activity from two columns ("Approve" and
// "Invoice" as "Approve - Invoice"). The file is rewritten in the browser
// with the joined column added, as the date and time columns are joined.

import { looseTimeText } from "./loose-times";
import type { StepDurationChoice } from "./csv-step-duration";
import { csvHeaderNames, csvRecords } from "./app-logic";
import { fileRewrittenInPieces, forEachPieceOf, writtenTimeText } from "./csv-date-time";
import { nextTurn } from "./slices";
import { tableJob } from "./table-jobs";
import { eachPieceBy, fileRewrittenBy, helped, writtenFile } from "./table-work";

/** How the activity is taken from two columns, and which rows are read. */
export interface ActivityJoin {
  /** The activity column picked, and the column joined to it. */
  first: string;
  second: string;
  /** The joined column's name in the rewritten file. */
  name: string;
  /** Between the two values ("status: Done", "Approve - Invoice"). */
  separator: string;
  /** Only the rows whose `first` is this value (one field of a change history), with `second` alone as the activity. */
  only?: string;
  /**
   * Round LM-C59: with `only`, the changes of these fields read too, each as the field and its new value ("assignee:
   * carla"; a field of more than WIDE_FIELD values as "assignee changed"): a status with the reassignments between.
   */
  also?: string[];
  /**
   * Round LM-C58: a change history read as every field: a field with more than WIDE_FIELD different new values (a
   * description, a summary, a due date) is read as "description changed" rather than one step per value.
   */
  history?: boolean;
  /**
   * Round LM-C58: with `only`, the other fields of a change history kept at each of its changes as they stood then
   * (who the issue was assigned to when its status changed): read from the case column and the time column(s).
   */
  carry?: FieldCarry;
}

/** Round LM-C58: what the other fields' values at each change are read from. */
export interface FieldCarry {
  /** The case column (an issue key). */
  caseColumn: string;
  /** The time column, or a date column and a time-of-day column. */
  timeColumns: string[];
  /** Whether a date written with slashes reads day first ("18/02/2025"). */
  dayFirst?: boolean;
  /** The change history's old-value column, for a field's value before its first change. */
  oldColumn?: string | null;
}

/**
 * The name of a column of field names in a change history ("Field", "fieldname", "FNAME", "Feld"). Round LM-C67:
 * "Field/Event" (Salesforce's history reports), "Field Caption" (Dynamics beside its "Field No."), "Field Label".
 * Round LM-C68: "Changes - Field name" beside "Changes - New value" (Zendesk's reports).
 */
const FIELD_NAME = /^(?:changes?[ _-]+|changed[ _-]?)?(?:field|feld)(?:[ _-]?(?:name|caption|label|description)|\s*\/\s*event)?$|^fname$|^(?:changed[ _-]?)?(?:attribute|property)$/i;
/** Round LM-C109: whether a column of field names is named so that it is read as one. */
export const fieldNamed = (name: string): boolean => FIELD_NAME.test(name.trim());
/** The name of a column of new values ("To", "New value", "newvalue", "VALUE_NEW", "Neuer Wert", "to_string", Odoo's "New Value Char"; round LM-C114: Workfront's "New Text Value", SugarCRM's "after_value_string"). */
const NEW_VALUE = /^(?:changes?[ _-]+)?(?:to|to[ _-]?(?:string|value)|new|new[ _-]?(?:text[ _-]?|number[ _-]?|date[ _-]?)?value(?:[ _-]?(?:char|text|string))?|after[ _-]?value(?:[ _-]?(?:text|string))?|value[ _-]?(?:new|to)|neuer[ _-]?wert|wert[ _-]?neu|nach|after)$/i;
/** The name of a column of old values: never the activity of a change history. */
const OLD_VALUE = /^(?:changes?[ _-]+)?(?:removed|from|from[ _-]?(?:string|value)|old|(?:old|previous|before)[ _-]?(?:text[ _-]?|number[ _-]?|date[ _-]?)?value(?:[ _-]?(?:char|text|string))?|value[ _-]?(?:old|from)|alter[ _-]?wert|wert[ _-]?alt|von|before|(?:list|status|state|stage)[ _-]?(?:before|from|old|alt)|(?:previous|old|alter|from)[ _-]?(?:list|status|state|stage)|(?:transitioned|moved|changed)[ _-]?from)$/i;
/** A field that holds a state: read alone first ("status", "Status", "state", "STAT", "stage", "phase"). */
const STATE_FIELD = /^(?:status|state|stat|stage|phase|zustand|statut|estado|sg_status_list)$/i;

/** Round LM-C229: or written in one word, as HubSpot names its properties ("dealstage", "lifecyclestage"). */
const WORD_STATE_FIELD = /^(?:deal|life ?cycle|ticket|lead|order|case|issue|contact)(?:status|stage|state)$/i;
/** Round LM-C229: a history that tells what each field became and not what it was: HubSpot's "Property name", "Property value"; Fivetran's "field_name", "value". */
const LONE_FIELD = /^(?:property|attribute|field)(?:[ _-]?(?:name|id|label))?$/i, LONE_VALUE = /^(?:(?:property|attribute|field)[ _-]?)?value$/i;

/** Round LM-C67: or one named with the thing whose state it is ("Case Status", "StageName", "System.State"), where none is named so alone. */
const OWN_STATE_FIELD = /^(?:[a-z]+[ _.-]){1,2}(?:status|state|stage)$|^stage[ _-]?name$/i;

export interface ChangeLogColumns {
  /** The column of field names, and the column of new values. */
  field: string;
  value: string;
  /** The column of old values, when there is one. */
  old: string | null;
  /** The fields in the sampled rows, most rows first. */
  fields: Array<{ name: string; rows: number }>;
  /** The field read alone at first: one holding a state, else none (every field). */
  preferred: string | null;
}

/** What an audit trail says was done ("Action", "Audit event", "Operation type"). */
const ACTED = /^(?:audit[ _-]?|event[ _-]?)?(?:action|activity|event|operation)(?:[ _-]?(?:type|name))?$/i;
/** What is done with a record besides changing it. */
const CHECKED = /\b(?:query|queries|verified|signed|e-?signature|locked|unlocked|frozen|reviewed)\b/i;
/**
 * Round OW: a clinical trial's audit trail names the field and its new value of each entry, and in "Action" what was done: "Data
 * Entered", "Query Opened", "Query Answered", "Form Verified". Its steps were "Weight changed" and "Heart Rate changed". Where two
 * kinds of rows or more give no new value at all, the rows tell more than changes of fields.
 */
function actsBeside(names: readonly string[], rows: readonly string[][], valueAt: number): boolean {
  return names.some((name, at) => {
    if (!ACTED.test(name.trim())) return false;
    const kinds = new Map<string, { rows: number; told: number }>();
    for (const row of rows) {
      const kind = (row[at] ?? "").trim();
      if (!kind) return false;
      const seen = kinds.get(kind) ?? { rows: 0, told: 0 };
      seen.rows += 1;
      if ((row[valueAt] ?? "").trim()) seen.told += 1;
      kinds.set(kind, seen);
    }
    if (kinds.size < 2 || kinds.size > 40) return false;
    // The first rows of a trail sorted by time are nearly all of data entered.
    if ([...kinds].some(([kind, { told }]) => told === 0 && CHECKED.test(kind))) return true;
    const silent = [...kinds.values()].filter((kind) => kind.rows > 1 && kind.told === 0);
    return kinds.size > 2 && silent.length > 1 && silent.reduce((sum, kind) => sum + kind.rows, 0) >= rows.length * 0.1;
  });
}

/** Round LM-C57: whether the file is a change history (a field column beside a new-value column), from its names and sampled rows. */
export function changeLogColumns(names: readonly string[], rows: readonly string[][]): ChangeLogColumns | null {
  let fieldAt = names.findIndex((name) => FIELD_NAME.test(name.trim()));
  let valueAt = names.findIndex((name) => NEW_VALUE.test(name.trim()));
  // Round LM-C71: YouTrack and Bugzilla write what a field held and holds as "removed" and "added", Bugzilla the field as "what".
  const added = names.findIndex((name) => /^added$/i.test(name.trim()));
  if (valueAt < 0 && added >= 0 && names.some((name) => /^removed$/i.test(name.trim()))) {
    valueAt = added;
    if (fieldAt < 0) fieldAt = names.findIndex((name) => /^what$/i.test(name.trim()));
  }
  // Smartsheet's cell history: "Column" beside "Old Value" and "New Value". Round LM-C336: "Attribute Name" (ShotGrid, SAP CRM).
  const columnNamed = () => names.findIndex((name) => /^(?:column|attribute|parameter)(?:[ _-]?(?:name|title))?$/i.test(name.trim()));
  // Round LM-C111: its activity log names the new value alone ("New Value" beside "Column").
  if (valueAt >= 0 && fieldAt < 0) fieldAt = columnNamed();
  // Round LM-C342: "key" ("status", "assignee") beside "oldValue" and "newValue" of SonarQube's changes: the two fields were the cases of 60 issues.
  if (valueAt >= 0 && fieldAt < 0 && names.some((name) => OLD_VALUE.test(name.trim()))) fieldAt = names.findIndex((name) => /^(?:diffs?[ _.-]?)?key$/i.test(name.trim()));
  // Round LM-C69: "Column" and "Value" beside "Previous value" (monday.com's activity log).
  if (valueAt < 0 && names.some((name) => OLD_VALUE.test(name.trim()))) {
    valueAt = names.findIndex((name) => /^(?:current[ _-]?)?value$/i.test(name.trim()));
    if (fieldAt < 0) fieldAt = columnNamed();
  }
  // Round LM-C111: "Property", "Old value" and "Value" (Redmine's journals).
  if (fieldAt >= 0 && valueAt < 0 && names.some((name) => OLD_VALUE.test(name.trim()))) valueAt = names.findIndex((name) => /^value$/i.test(name.trim()));
  // Round LM-C108: ServiceNow's metric instances: what was measured ("Incident State Duration") in "definition", the state it was in "value".
  const measured = fieldAt < 0 && valueAt < 0 && names.some((name) => /^(?:mi_)?start(?:[ _]?(?:time|at))?$/i.test(name.trim()));
  if (measured) {
    fieldAt = names.findIndex((name) => /^(?:mi_|metric[ _.]?)?definition(?:\.name)?$/i.test(name.trim()));
    valueAt = names.findIndex((name) => /^(?:mi_)?value$/i.test(name.trim()));
  }
  const loneValue = names.findIndex((name) => LONE_VALUE.test(name.trim())), loneField = [LONE_FIELD, /^name$/i].map((pattern) => names.findIndex((name) => pattern.test(name.trim()))).find((at) => at >= 0) ?? -1;
  const lone = valueAt < 0 && loneValue >= 0 && loneField >= 0;
  if (lone) { fieldAt = loneField; valueAt = loneValue; }
  if (fieldAt < 0 || valueAt < 0) return null;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const field = (row[fieldAt] ?? "").trim();
    if (field) counts.set(field, (counts.get(field) ?? 0) + 1);
  }
  // Field names repeat: a handful of fields changed again and again, not a value per row.
  const filled = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (!counts.size || counts.size > Math.max(3, filled * 0.5) || counts.size > 200) return null;
  const fields = [...counts].map(([name, count]) => ({ name, rows: count })).sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name));
  const old = names.find((name) => OLD_VALUE.test(name.trim())) ?? null;
  const preferred = fields.find((field) => STATE_FIELD.test(field.name))?.name ?? fields.find((field) => OWN_STATE_FIELD.test(field.name))?.name ?? fields.find((field) => WORD_STATE_FIELD.test(field.name))?.name ?? (measured ? fields.find((field) => /\b(?:state|status|stage)(?: duration)?$/i.test(field.name.trim()))?.name : undefined) ?? null;
  // Named so, it could be measurements ("name": "temperature"): a history of records has a field with their state.
  if (lone && !preferred) return null;
  if (!preferred && actsBeside(names, rows, valueAt)) return null;
  return { field: names[fieldAt], value: names[valueAt], old, fields, preferred };
}

/** Whether a column name is a change history's old values (never guessed as the activity). */
export const oldValueColumn = (name: string): boolean => OLD_VALUE.test(name.trim());

/** A name for the joined column that the file does not have yet: "Activity", else "First + Second". */
export function joinedName(names: readonly string[], first: string, second: string, only?: string): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  for (const candidate of [only ? `${only}` : "Activity", "Activity", `${first} + ${second}`, `${first} + ${second} (joined)`]) {
    if (candidate.trim() && !taken.has(candidate.trim().toLowerCase())) return candidate;
  }
  let index = 2;
  while (taken.has(`activity ${index}`)) index++;
  return `Activity ${index}`;
}

/** The activity a row gets: the two values joined (either alone when the other is empty). */
export function joinedActivity(first: string, second: string, separator: string): string {
  const a = first.trim(), b = second.trim();
  return a && b ? `${a}${separator}${b}` : a || b;
}

const field = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * The CSV text with the joined activity column added at the end of each row; with `only`, just the rows of that field,
 * their new value as the activity (the header always kept).
 */
export function withJoinedActivity(text: string, delimiter: string, join: ActivityJoin, history?: FieldHistory, firstRow = 0, onRows?: (next: number) => void,
  /** Round LM-C58: fields read as "field changed" (wideFields). */ wide?: ReadonlySet<string>): string {
  const piece = rowsOf(text, delimiter);
  if (!piece) return text;
  const { header, rows } = piece, carried = history?.fields.length ? history.at(header) : undefined, lines = [joinedHeader(header, delimiter, join, history?.fields)];
  joinedRows(piece, delimiter, join, wide, (line, values, at) => {
    lines.push(carried ? line + carriedCells(history!.valuesAt((values[carried.case] ?? "").trim(), history!.timeOf(values, carried.times), firstRow + at), delimiter) : line);
  });
  onRows?.(firstRow + rows.length);
  return lines.join("\n") + "\n";
}

interface Rows { header: string[]; rows: string[][] }
/** The rows of a piece, without blank ones; null for no text. */
function rowsOf(text: string, delimiter: string): Rows | null {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return null;
  const rows: string[][] = [];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length > 1 || values[0].trim() !== "") rows.push(values);
  }
  return { header: csvHeaderNames(records[0], delimiter), rows };
}

const joinedColumns = (header: readonly string[], join: ActivityJoin) => [join.first, join.second].map((name) => {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`The file has no "${name}" column.`);
  return index;
});
// Round LM-C58: one field read alone leaves out its field column (the same name on every row) and its new values
// (the activity now): both came back as columns of their own in Cases by attribute.
const shownCells = (values: readonly string[], join: ActivityJoin, first: number, second: number) => join.only === undefined ? values : values.filter((_, index) => index !== first && index !== second);
const carriedCells = (values: readonly string[], delimiter: string) => values.map((value) => delimiter + field(value, delimiter)).join("");

function joinedHeader(header: readonly string[], delimiter: string, join: ActivityJoin, carried: FieldHistory["fields"] = []): string {
  const [first, second] = joinedColumns(header, join);
  return [...shownCells(header, join, first, second), join.name, ...carried.map((item) => item.column)].map((value) => field(value, delimiter)).join(delimiter);
}

/** Each row that stays as it is written, but for the fields carried to it: `visit` gets its cells and its place among the rows too. */
function joinedRows({ header, rows }: Rows, delimiter: string, join: ActivityJoin, wide: ReadonlySet<string> | undefined, visit: (line: string, values: string[], at: number) => void): void {
  const [first, second] = joinedColumns(header, join), only = join.only?.trim();
  const also = new Set(only === undefined ? [] : join.also ?? []);
  rows.forEach((values, at) => {
    const name = (values[first] ?? "").trim();
    if (only !== undefined && name !== only && !also.has(name)) return;
    const activity = only !== undefined && name === only ? (values[second] ?? "").trim() : wide?.has(name) ? `${name} changed` : joinedActivity(name, values[second] ?? "", join.separator);
    while (values.length < header.length) values.push("");
    values.length = header.length;
    visit([...shownCells(values, join, first, second), activity].map((value) => field(value, delimiter)).join(delimiter), values, at);
  });
}

const joinedJob = tableJob("joined activity", ({ delimiter, join, wide }: { delimiter: string; join: ActivityJoin; wide?: ReadonlySet<string> }) => (piece) => withJoinedActivity(piece, delimiter, join, undefined, 0, undefined, wide));

/** A piece of a change history: the changes of the other fields, and the rows that stay but for the fields carried to them: the case, time and place of each. */
interface HistoryPiece { changes: PieceChanges; header: string; lines: string[]; ids: string[]; times: Float64Array; places: Int32Array }
const historyJob = tableJob("change history", ({ delimiter, join, wide }: { delimiter: string; join: ActivityJoin; wide?: ReadonlySet<string> }) => (piece): HistoryPiece => {
  const rows = rowsOf(piece, delimiter)!, history = new FieldHistory(join), changes = history.changesIn(rows), at = history.at(rows.header);
  const lines: string[] = [], ids: string[] = [], times: number[] = [], places: number[] = [];
  joinedRows(rows, delimiter, join, wide, (line, values, place) => { lines.push(line); ids.push((values[at.case] ?? "").trim()); times.push(history.timeOf(values, at.times)); places.push(place); });
  return { changes, header: joinedHeader(rows.header, delimiter, join), lines, ids, times: Float64Array.from(times), places: Int32Array.from(places) };
});

/** The file with the joined activity column (see withJoinedActivity), rewritten in pieces; with `carry`, gone through twice. */
export async function fileWithJoinedActivity(file: File, delimiter: string, join: ActivityJoin): Promise<File> {
  // Every field, or (round LM-C59) one field with others beside it: a field of many values reads as "field changed".
  const wide = join.history && (join.only === undefined || join.also?.length) ? await wideFields(file, delimiter, join) : undefined;
  if (join.only === undefined || !join.carry) return fileRewrittenBy(file, joinedJob, { delimiter, join, wide });
  const history = new FieldHistory(join);
  if (helped(file)) {
    // Round OO: the rows are read by helpers, once. What the changes of a case come to is told here, once all are known.
    const pieces: Array<HistoryPiece & { from: number }> = [], parts: Blob[] = [], texts: string[] = [];
    await eachPieceBy(file, historyJob, { delimiter, join, wide }, (piece) => { pieces.push({ ...piece, from: history.rows }); history.take(piece.changes); });
    history.settle();
    for (const { header, lines, ids, times, places, from } of pieces) {
      const carried = history.fields.length > 0, own = carried ? lines.map((line, at) => line + carriedCells(history.valuesAt(ids[at], times[at], from + places[at]), delimiter)) : lines;
      if (!texts.length) own.unshift(header + carriedCells(history.fields.map(({ column }) => column), delimiter));
      const text = own.length ? own.join("\n") + "\n" : "";
      parts.push(new Blob([text]));
      texts.push(text);
      await nextTurn();
    }
    return writtenFile(file, file.name, parts, texts);
  }
  await forEachPieceOf(file, (text) => history.read(text, delimiter));
  history.settle();
  let row = 0;
  return fileRewrittenInPieces(file, (text) => withJoinedActivity(text, delimiter, join, history, row, (next) => { row = next; }, wide));
}

/** Round LM-C58: a field with more different new values than this reads as "field changed" when every field is read. */
export const WIDE_FIELD = 20;

const wideJob = tableJob("wide fields", ({ delimiter, first, second }: { delimiter: string; first: string; second: string }) => (piece) => {
  const { header, rows } = rowsOf(piece, delimiter) ?? { header: [], rows: [] }, fieldAt = header.indexOf(first), valueAt = header.indexOf(second), values = new Map<string, Set<string>>();
  if (fieldAt < 0 || valueAt < 0) return values;
  for (const row of rows) {
    const field = (row[fieldAt] ?? "").trim();
    if (!field) continue;
    let seen = values.get(field);
    if (!seen) values.set(field, seen = new Set());
    if (seen.size <= WIDE_FIELD) seen.add((row[valueAt] ?? "").trim());
  }
  return values;
});
/** The fields of a change history with more than WIDE_FIELD different new values (the whole file read once). */
export async function wideFields(file: File, delimiter: string, { first, second }: Pick<ActivityJoin, "first" | "second">): Promise<Set<string>> {
  const values = new Map<string, Set<string>>();
  await eachPieceBy(file, wideJob, { delimiter, first, second }, (found) => {
    for (const [field, own] of found) {
      const seen = values.get(field);
      if (!seen) values.set(field, own); else for (const value of own) if (seen.size <= WIDE_FIELD) seen.add(value);
    }
  });
  return new Set([...values].filter(([, seen]) => seen.size > WIDE_FIELD).map(([field]) => field));
}

/** Round LM-C58: the sampled fields whose new values run long on average (not carried; see FieldHistory). */
export function longTextFields(columns: ChangeLogColumns, names: readonly string[], rows: readonly string[][]): Set<string> {
  const fieldAt = names.indexOf(columns.field), valueAt = names.indexOf(columns.value);
  const totals = new Map<string, { rows: number; length: number }>();
  for (const row of rows) {
    const field = (row[fieldAt] ?? "").trim();
    if (!field) continue;
    const total = totals.get(field) ?? { rows: 0, length: 0 };
    total.rows += 1; total.length += (row[valueAt] ?? "").trim().length;
    totals.set(field, total);
  }
  return new Set([...totals].filter(([, total]) => total.length / total.rows > LONG_TEXT).map(([field]) => field));
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Round LM-C75: PostgreSQL's "+01" stands for "+01:00" behind a time of day; behind a date alone it is no offset.
const ISO_TIME = /^(?!\d{4}-\d{1,2}-\d{1,2}\s*[+-]\d{2}$)(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
// Round LM-C183: "13-01-2026 08.05" as well.
const NUMERIC_TIME = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})(?:[ T,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:[.,](\d{1,9}))?)?\s*([ap]\.?m\.?)?)?$/i;
// Jira's own "18/Feb/25 10:00 AM" (and "18-Feb-2025 10:00").
const NAMED_MONTH_TIME = /^(\d{1,2})[/ -]([a-z]{3})[a-z]*\.?[/ -](\d{2}|\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?)?$/i;

// "Feb 18, 2025 10:09 AM".
const MONTH_FIRST_TIME = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?)?$/i;

const hourOf = (hour: number, half: string | undefined) => half ? hour % 12 + (/^p/i.test(half) ? 12 : 0) : hour;
const fullYear = (text: string) => text.length === 2 ? Number(text) + (Number(text) < 70 ? 2000 : 1900) : Number(text);

/** Two digits of a text as a number; NaN where they are none. */
const twoDigits = (text: string, at: number): number => {
  const a = text.charCodeAt(at) - 48, b = text.charCodeAt(at + 1) - 48;
  return a >= 0 && a <= 9 && b >= 0 && b <= 9 ? a * 10 + b : Number.NaN;
};
/**
 * Round OO: "2025-02-18 10:00:00", as most tables write it, read digit by digit in a fraction of the time ISO_TIME takes; NaN for
 * any other text. Round OU: with thousandths behind it too, and "02/18/2025 10:00:00 PM", "18.02.2025 10:00" and their days.
 */
export function plainTime(text: string, dayFirst = false): number {
  const { length } = text;
  if (length < 10 || length > 23) return Number.NaN;
  const mark = text.charCodeAt(2);
  if (mark === 47 || mark === 46 || mark === 45) {
    if (text.charCodeAt(5) !== mark) return Number.NaN;
    const first = twoDigits(text, 0), second = twoDigits(text, 3), year = twoDigits(text, 6) * 100 + twoDigits(text, 8), days = dayFirst || mark !== 47;
    let hour = 0, minute = 0, second60 = 0;
    if (length > 10) {
      if (text.charCodeAt(10) !== 32 || text.charCodeAt(13) !== 58) return Number.NaN;
      hour = twoDigits(text, 11);
      minute = twoDigits(text, 14);
      let end = 16;
      if (text.charCodeAt(16) === 58) { second60 = twoDigits(text, 17); end = 19; }
      if (length === end + 3) {
        const half = text.charCodeAt(end + 1) | 32, m = text.charCodeAt(end + 2) | 32;
        if (text.charCodeAt(end) !== 32 || half !== 97 && half !== 112 || m !== 109) return Number.NaN;
        hour = hour % 12 + (half === 112 ? 12 : 0);
      } else if (length !== end) return Number.NaN;
    }
    return Date.UTC(year, (days ? second : first) - 1, days ? first : second, hour, minute, second60);
  }
  if (length !== 19 && length !== 23 || text.charCodeAt(4) !== 45 || text.charCodeAt(7) !== 45 || text.charCodeAt(13) !== 58 || text.charCodeAt(16) !== 58) return Number.NaN;
  const between = text.charCodeAt(10);
  if (between !== 32 && between !== 84) return Number.NaN;
  let thousandths = 0;
  if (length === 23) {
    if (text.charCodeAt(19) !== 46) return Number.NaN;
    const last = text.charCodeAt(22) - 48;
    thousandths = last >= 0 && last <= 9 ? twoDigits(text, 20) * 10 + last : Number.NaN;
  }
  return Date.UTC(twoDigits(text, 0) * 100 + twoDigits(text, 2), twoDigits(text, 5) - 1, twoDigits(text, 8), twoDigits(text, 11), twoDigits(text, 14), twoDigits(text, 17), thousandths);
}

/**
 * Round LM-C58: a change's time in ms, to order the changes of one case (a wall time read as UTC, an offset applied);
 * NaN for text it does not read.
 */
export function changeTime(text: string, dayFirst = false): number {
  const value = text.trim();
  if (!value) return Number.NaN;
  const plain = plainTime(value, dayFirst);
  if (!Number.isNaN(plain)) return plain;
  let match = ISO_TIME.exec(value);
  if (match) {
    const [, y, mo, d, h, mi, s, f, zone] = match;
    let time = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), Number(((f ?? "") + "000").slice(0, 3)));
    if (zone && zone.toUpperCase() !== "Z") {
      const digits = zone.replace(":", "");
      time -= (digits[0] === "-" ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5))) * 60_000;
    }
    return time;
  }
  match = NUMERIC_TIME.exec(value);
  if (match) {
    const [, a, separator, b, y, h, mi, s, f, half] = match;
    const first = separator === "." || separator === "-" || dayFirst;
    const [day, month] = first ? [Number(a), Number(b)] : [Number(b), Number(a)];
    return Date.UTC(fullYear(y), month - 1, day, hourOf(Number(h ?? 0), half), Number(mi ?? 0), Number(s ?? 0), Number(((f ?? "") + "000").slice(0, 3)));
  }
  match = NAMED_MONTH_TIME.exec(value);
  if (match) {
    const [, d, name, y, h, mi, s, half] = match;
    const month = MONTH_NAMES.indexOf(name.toLowerCase());
    if (month >= 0) return Date.UTC(fullYear(y), month, Number(d), hourOf(Number(h ?? 0), half), Number(mi ?? 0), Number(s ?? 0));
  }
  match = MONTH_FIRST_TIME.exec(value);
  if (match) {
    const [, name, d, y, h, mi, s, half] = match;
    const month = MONTH_NAMES.indexOf(name.toLowerCase());
    if (month >= 0) return Date.UTC(Number(y), month, Number(d), hourOf(Number(h ?? 0), half), Number(mi ?? 0), Number(s ?? 0));
  }
  const written = writtenTimeText(value);
  if (written) return changeTime(written);
  // Round LM-C68: "Mo, 03.02.2025 um 08:05 Uhr".
  const loose = looseTimeText(value, dayFirst);
  if (loose) return changeTime(loose);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Round LM-C62: a time `seconds` later, written as the time itself is written ("05/Mar/25 11:30 PM" and an hour:
 * "06/Mar/25 12:30 AM"), so a column of both reads as one; the time as it is where its form is not known or has no
 * clock. Seconds the form does not write are cut.
 */
export function laterTime(text: string, seconds: number, dayFirst = false): string {
  const value = text.trim();
  const iso = ISO_TIME.exec(value), numeric = iso ? null : NUMERIC_TIME.exec(value), named = iso || numeric ? null : NAMED_MONTH_TIME.exec(value);
  const clock = iso?.[4] ?? numeric?.[5] ?? named?.[4];
  const zone = iso?.[8] ?? "";
  const from = changeTime(zone ? value.slice(0, -zone.length) : value, dayFirst);
  if (clock === undefined || !Number.isFinite(from) || !Number.isFinite(seconds)) return value;
  const time = new Date(from + seconds * 1000);
  const two = (number: number) => String(number).padStart(2, "0");
  const half = numeric?.[9] ?? named?.[7];
  const hours = half ? time.getUTCHours() % 12 || 12 : time.getUTCHours();
  const suffix = half ? ` ${time.getUTCHours() < 12 ? "AM" : "PM"}` : "";
  const withSeconds = (iso?.[6] ?? numeric?.[7] ?? named?.[6]) !== undefined ? `:${two(time.getUTCSeconds())}` : "";
  const wall = `${two(hours)}:${two(time.getUTCMinutes())}${withSeconds}${suffix}`;
  const year = (written: string) => written.length === 2 ? two(time.getUTCFullYear() % 100) : String(time.getUTCFullYear());
  if (iso) return `${time.getUTCFullYear()}-${two(time.getUTCMonth() + 1)}-${two(time.getUTCDate())}${value.includes("T") || value.includes("t") ? "T" : " "}${wall}${zone}`;
  if (numeric) {
    const first = numeric[2] === "." || numeric[2] === "-" || dayFirst;
    const day = two(time.getUTCDate()), month = two(time.getUTCMonth() + 1);
    return `${(first ? [day, month] : [month, day]).join(numeric[2])}${numeric[2]}${year(numeric[4])} ${wall}`;
  }
  const month = MONTH_NAMES[time.getUTCMonth()], separator = /^\d{1,2}([/ -])/.exec(value)![1];
  return [two(time.getUTCDate()), month[0].toUpperCase() + month.slice(1), year(named![3])].join(separator) + ` ${wall}`;
}

/** Round LM-C58: the fields carried at most, the most changed first. */
const CARRIED_FIELDS = 12;
/** A field whose new values run longer than this on average (a description, a comment) is not carried. */
const LONG_TEXT = 60;

interface FieldChange { time: number; row: number; old: string; value: string }
/** Round OO: the changes in a piece of the file as it goes from a helper to the page: for each its row and the places of its case, field, old and new value among `texts`. */
interface PieceChanges { header: string[]; rows: number; texts: string[]; untimed: ReadonlySet<string>; changes: Int32Array; times: Float64Array }
const CHANGE = 5;

/**
 * Round LM-C58: every change of every field of a change history, by case, to give each change of the field read
 * alone the other fields' values as they stood then: the last change at or before it (the same time counts: Jira
 * writes a status change and its new assignee as one entry), or before a field's first change its old value. A
 * case whose times do not all read is taken in file order.
 */
export class FieldHistory {
  private readonly changes = new Map<string, Map<string, FieldChange[]>>();
  private readonly untimed = new Set<string>();
  private readonly totals = new Map<string, { rows: number; length: number }>();
  private row = 0;
  private header: string[] | null = null;
  /** The fields carried, and the names of their columns. */
  fields: Array<{ field: string; column: string }> = [];

  constructor(private readonly join: ActivityJoin) {}

  private columns(header: string[]) {
    const at = (name: string) => header.indexOf(name);
    const carry = this.join.carry!;
    return { field: at(this.join.first), value: at(this.join.second), case: at(carry.caseColumn), times: carry.timeColumns.map(at), old: carry.oldColumn ? at(carry.oldColumn) : -1 };
  }

  /** A row's time from its time column(s). */
  timeOf(values: string[], times: number[]): number {
    const carry = this.join.carry!;
    const texts = times.map((index) => (values[index] ?? "").trim());
    if (texts.length === 1) return changeTime(texts[0], carry.dayFirst);
    const [date, time] = texts;
    // SAP writes UDATE "20250218" and UTIME "100000".
    if (/^\d{8}$/.test(date) && /^\d{4,6}$/.test(time)) return changeTime(date + time.padStart(6, "0"), carry.dayFirst);
    return changeTime(`${date} ${time}`, carry.dayFirst);
  }

  /** The rows read so far. */
  get rows(): number { return this.row; }

  /** Pass one: a piece of the file (header first). */
  read(text: string, delimiter: string): void {
    const rows = rowsOf(text, delimiter);
    if (rows) this.take(this.changesIn(rows));
  }

  /** What a piece says of the other fields, and of the cases some of whose times do not read. */
  changesIn({ header, rows }: Rows): PieceChanges {
    const at = this.columns(header), texts: string[] = [], known = new Map<string, number>(), changes: number[] = [], times: number[] = [], untimed = new Set<string>();
    const found = { header, rows: rows.length, texts, untimed, changes: new Int32Array(0), times: new Float64Array(0) };
    if (at.field < 0 || at.value < 0 || at.case < 0 || at.times.some((index) => index < 0)) return { ...found, rows: 0 };
    const place = (text: string) => { let own = known.get(text); if (own === undefined) { known.set(text, own = texts.length); texts.push(text); } return own; };
    rows.forEach((values, row) => {
      const id = (values[at.case] ?? "").trim(), field = (values[at.field] ?? "").trim();
      const time = this.timeOf(values, at.times);
      if (Number.isNaN(time)) untimed.add(id);
      if (!field || field === this.join.only) return;
      changes.push(row, place(id), place(field), place(at.old >= 0 ? (values[at.old] ?? "").trim() : ""), place((values[at.value] ?? "").trim()));
      times.push(time);
    });
    return { ...found, changes: Int32Array.from(changes), times: Float64Array.from(times) };
  }

  /** Adds what was found in the next piece. */
  take({ header, rows, texts, untimed, changes, times }: PieceChanges): void {
    this.header ??= header;
    for (const id of untimed) this.untimed.add(id);
    for (let at = 0, change = 0; at < changes.length; at += CHANGE, change++) {
      const id = texts[changes[at + 1]], field = texts[changes[at + 2]], value = texts[changes[at + 4]];
      let byField = this.changes.get(id);
      if (!byField) this.changes.set(id, byField = new Map());
      let list = byField.get(field);
      if (!list) byField.set(field, list = []);
      list.push({ time: times[change], row: this.row + changes[at], old: texts[changes[at + 3]], value });
      const total = this.totals.get(field);
      if (total) { total.rows += 1; total.length += value.length; } else this.totals.set(field, { rows: 1, length: value.length });
    }
    this.row += rows;
  }

  /** After pass one: each case's changes in time order (file order for an untimed case), and the fields carried. */
  settle(header: readonly string[] = this.header ?? []): void {
    for (const [id, byField] of this.changes) {
      const timed = !this.untimed.has(id);
      for (const list of byField.values()) list.sort((a, b) => (timed ? a.time - b.time : 0) || a.row - b.row);
    }
    const taken = new Set([...header, this.join.name].map((name) => name.trim().toLowerCase()));
    this.fields = [...this.totals]
      .filter(([, total]) => total.length / total.rows <= LONG_TEXT)
      .sort((a, b) => b[1].rows - a[1].rows || a[0].localeCompare(b[0]))
      .slice(0, CARRIED_FIELDS)
      .map(([field]) => {
        let column = field;
        if (taken.has(column.toLowerCase())) column = `${field} (at this step)`;
        taken.add(column.toLowerCase());
        return { field, column };
      });
  }

  /** The carried fields' values at a change of the field read alone (the row's own time and place in the file). */
  valuesAt(id: string, time: number, row: number): string[] {
    const byField = this.changes.get(id);
    const timed = !this.untimed.has(id);
    return this.fields.map(({ field }) => {
      const list = byField?.get(field);
      if (!list?.length) return "";
      // The last change at or before this one: by time (then file order), or by file order alone.
      const before = (change: FieldChange) => timed ? change.time <= time : change.row <= row;
      let low = 0, high = list.length;
      while (low < high) { const mid = (low + high) >> 1; if (before(list[mid])) low = mid + 1; else high = mid; }
      return low ? list[low - 1].value : list[0].old;
    });
  }

  /** The case and time columns of a header, for pass two. */
  at(header: string[]) { return this.columns(header); }
}

/** What the picker says of the activity taken from two columns. */
export function activityJoinText(join: ActivityJoin, changeLog: boolean): string {
  if (join.only !== undefined && join.also?.length) {
    const others = join.also.map((name) => `“${name}”`).join(", ").replace(/, ([^,]*)$/, " and $1");
    return `The changes of “${join.only}” are read as steps (its new values, “${join.second}”), and those of ${others} beside them as the field and its new value (“${join.also[0]}${join.separator}…”; a field of more than ${WIDE_FIELD} different values as “${join.also[0]} changed”).`;
  }
  if (join.only !== undefined) return join.carry ? `Only the changes of “${join.only}” are read as steps: its new values (“${join.second}”).`
    : `Only the changes of “${join.only}” are read: its new values (“${join.second}”) are the steps, the changes of other fields left out.`;
  if (changeLog) return `Each change is read as the field and its new value together (“${join.first}${join.separator}${join.second}”, such as “status: Done”), in a new column “${join.name}”; a field with more than ${WIDE_FIELD} different values (a description, a summary, a date) as the field alone (“description changed”).`;
  return `The activity joins “${join.first}” and “${join.second}” (“${join.first}${join.separator}${join.second}”), in a new column “${join.name}”.`;
}

/** Round LM-C58: whether dates written with slashes read day first ("18/02/2025"): one of them starts above 12. */
export function slashDatesDayFirst(texts: readonly string[]): boolean {
  return texts.some((text) => { const match = /^(\d{1,2})\/(\d{1,2})\//u.exec(text.trim()); return match !== null && Number(match[1]) > 12; });
}

/** Round LM-C58: what the picker says of the other fields kept at each change of the one read alone. */
export function carriedFieldsText(fields: readonly string[], only: string): string {
  const named = fields.slice(0, 4).map((name) => `“${name}”`).join(", ") + (fields.length > 4 ? " …" : "");
  return `The other field${fields.length === 1 ? "" : "s"} (${named}) ${fields.length === 1 ? "is" : "are"} kept at each step as ${fields.length === 1 ? "it" : "they"} stood when ${only} changed, as columns of their own; long text fields are left out.`;
}

/** Round LM-C58: how a file rewritten with a joined activity was made: the file as picked and the choices. */
export interface JoinedFileChoice {
  file: File;
  roles: Record<string, string | undefined>;
  join?: { second: string; only?: string; carry?: boolean; also?: string[] };
  /** Round LM-C59: a table of one row per case read with these date columns as steps. */
  steps?: string[];
  /** Round LM-C60: with `steps`, the column holding who did each step (empty: the resource picked for every step). */
  stepBy?: Record<string, string>;
  /** Round LM-C62: with `steps`, a step's start and end column read as two steps. */
  stepsApart?: boolean;
  /** Round LM-C194: with `steps`, the rows whose case has the name of one before it and began at another time: cases of their own. */
  namesAgain?: number;
  /** Round OR: with `steps`, the rows without a date in any of them, which are left out: cancelled flights. */
  undated?: number;
  /** Round LM-C362: the rows without a number in a list of bills, each a case of its own. */
  unnumbered?: number;
  /** Round LM-C194: or they were put together with it all the same. */
  namesTogether?: boolean;
  /** Round LM-C64: how long each step took, read from a column beside the timestamp (null: such a column left alone). */
  took?: StepDurationChoice | null;
  /** Round LM-C64: a table with the time spent in each status read with these columns as steps, from this date on. */
  statuses?: { columns: string[]; from: string };
  /** Round LM-C93: a new case starts after a pause of this many minutes (0: with each day), of the case column's or of the whole table. */
  visits?: { pause: number };
  /** Round LM-C222: the columns read together with the case column, where no single one names the case. */
  caseWith?: string[];
}
const joinedFiles = new WeakMap<File, JoinedFileChoice>();

/** Round LM-C58: remember the file a rewritten one came from, so its columns can be chosen again on the file as picked. */
export function rememberJoinedFile(rewritten: File, choice: JoinedFileChoice): void { joinedFiles.set(rewritten, choice); }

/** Round LM-C58: the file a rewritten one came from, and the choices it was made with (none for a file as picked). */
export const joinedFileChoice = (file: File | null | undefined): JoinedFileChoice | undefined => file ? joinedFiles.get(file) : undefined;
