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

import { csvHeaderNames, csvRecords } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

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
}

/** The name of a column of field names in a change history ("Field", "fieldname", "FNAME", "Feld"). */
const FIELD_NAME = /^(?:changed[ _-]?)?(?:field|feld)(?:[ _-]?name)?$|^fname$|^(?:changed[ _-]?)?(?:attribute|property)$/i;
/** The name of a column of new values ("To", "New value", "newvalue", "VALUE_NEW", "Neuer Wert", "to_string"). */
const NEW_VALUE = /^(?:to|to[ _-]?(?:string|value)|new|new[ _-]?value|newvalue|value[ _-]?new|neuer[ _-]?wert|wert[ _-]?neu|nach|after)$/i;
/** The name of a column of old values: never the activity of a change history. */
const OLD_VALUE = /^(?:from|from[ _-]?(?:string|value)|old|old[ _-]?value|oldvalue|value[ _-]?old|alter[ _-]?wert|wert[ _-]?alt|von|before)$/i;
/** A field that holds a state: read alone first ("status", "Status", "state", "STAT", "stage", "phase"). */
const STATE_FIELD = /^(?:status|state|stat|stage|phase|zustand|statut|estado)$/i;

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

/** Round LM-C57: whether the file is a change history (a field column beside a new-value column), from its names and sampled rows. */
export function changeLogColumns(names: readonly string[], rows: readonly string[][]): ChangeLogColumns | null {
  const fieldAt = names.findIndex((name) => FIELD_NAME.test(name.trim()));
  const valueAt = names.findIndex((name) => NEW_VALUE.test(name.trim()));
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
  const preferred = fields.find((field) => STATE_FIELD.test(field.name))?.name ?? null;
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
export function withJoinedActivity(text: string, delimiter: string, join: ActivityJoin): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const at = (name: string) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`The file has no "${name}" column.`);
    return index;
  };
  const first = at(join.first), second = at(join.second);
  const lines = [[...header, join.name].map((value) => field(value, delimiter)).join(delimiter)];
  const only = join.only?.trim();
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    if (only !== undefined && (values[first] ?? "").trim() !== only) continue;
    const activity = only !== undefined ? (values[second] ?? "").trim() : joinedActivity(values[first] ?? "", values[second] ?? "", join.separator);
    while (values.length < header.length) values.push("");
    values.length = header.length;
    values.push(activity);
    lines.push(values.map((value) => field(value, delimiter)).join(delimiter));
  }
  return lines.join("\n") + "\n";
}

/** The file with the joined activity column (see withJoinedActivity), rewritten in pieces. */
export const fileWithJoinedActivity = (file: File, delimiter: string, join: ActivityJoin): Promise<File> =>
  fileRewrittenInPieces(file, (text) => withJoinedActivity(text, delimiter, join));

/** What the picker says of the activity taken from two columns. */
export function activityJoinText(join: ActivityJoin, changeLog: boolean): string {
  if (join.only !== undefined) return `Only the changes of “${join.only}” are read: its new values (“${join.second}”) are the steps, the changes of other fields left out.`;
  if (changeLog) return `Each change is read as the field and its new value together (“${join.first}${join.separator}${join.second}”, such as “status: Done”), in a new column “${join.name}”.`;
  return `The activity joins “${join.first}” and “${join.second}” (“${join.first}${join.separator}${join.second}”), in a new column “${join.name}”.`;
}
