// Relate logs with two everyday CSV logs (round KT): pm4py's merge and
// interleavings read one case column, one timestamp column (and for
// interleavings one activity column) under the same name in both logs, so an
// orders log keyed by "Order ID" and an invoices log keyed by "Invoice ID"
// failed with "no column named case_id". Each log's columns are found here
// (what the form names when the log has it, else the header names and values,
// as on the start page) and renamed to case_id, activity and timestamp in the
// copies sent; the relation table's two columns are found by those names.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader, isDelimitedTextName } from "./app-logic";
import { guessCsvRoles } from "./csv-column-guess";
import { relationColumnPair } from "./related-overview";
import { type RelatedForm } from "./related-logs";

type Roles = { caseColumn?: string; activityColumn?: string; timestampColumn?: string };
type ReadCsv = { names: string[]; delimiter: string; header: string; body: string; rows: string[][] };

const NATIVE = { caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp" } as const;

async function readCsv(file: File): Promise<ReadCsv | null> {
  const raw = await file.text();
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const header = csvHeaderLine(text);
  if (!header) return null;
  const rows = csvDataRows(text, false, 200);
  const delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  const at = text.indexOf(header);
  const body = at < 0 ? "" : text.slice(at + header.length);
  return { names: csvHeaderNames(header, delimiter), delimiter, header, body, rows: rows.map((row) => csvHeaderNames(row, delimiter)) };
}

const quoted = (name: string, delimiter: string) => /["\r\n]/.test(name) || name.includes(delimiter) ? `"${name.replace(/"/g, '""')}"` : name;

/** The log's role columns: the form's name when this log has it, else the guess from its header and values. */
function rolesOf(csv: ReadCsv, wanted: Roles): Roles {
  const guess = guessCsvRoles(csv.names, csv.rows);
  const pick = (role: keyof Roles) => wanted[role] && csv.names.includes(wanted[role]!) ? wanted[role] : guess[role];
  return { caseColumn: pick("caseColumn"), activityColumn: pick("activityColumn"), timestampColumn: pick("timestampColumn") };
}

/** A copy of the CSV with its role columns renamed to case_id, activity and timestamp; null when another column already has one of those names. */
function renamed(file: File, csv: ReadCsv, roles: Roles): File | null {
  const rename = new Map<string, string>();
  for (const role of ["caseColumn", "activityColumn", "timestampColumn"] as const) if (roles[role]) rename.set(roles[role]!, NATIVE[role]);
  const names = csv.names.map((name) => rename.get(name) ?? name);
  if (new Set(names).size !== names.length) return null;
  const header = names.map((name) => quoted(name, csv.delimiter)).join(csv.delimiter);
  return new File([header + csv.body], file.name, { type: file.type || "text/csv" });
}

export type AlignedRelatedLogs = { form: RelatedForm; left: File; right: File; summary: string };

/**
 * The files and fields that let a merge or an interleavings comparison of two CSV logs run when their case, activity
 * or timestamp columns are named differently (or not the way pm4py names them); null when the form already fits or a
 * log is not a CSV.
 */
export async function alignRelatedCsvLogs(form: RelatedForm, left: File | null, right: File | null, relations: File | null): Promise<AlignedRelatedLogs | null> {
  if (form.method !== "merge" && form.method !== "interleavings") return null;
  if (form.method === "merge" && form.mergeInputFormat === "event_table_json") return null;
  if (!left || !right || !relations || !isDelimitedTextName(left.name) || !isDelimitedTextName(right.name)) return null;
  const merge = form.method === "merge";
  const keys = merge
    ? { caseColumn: "merge_case_id_key", timestampColumn: "merge_timestamp_key", leftRelation: "merge_left_column", rightRelation: "merge_right_column" }
    : { caseColumn: "csv_case_column", activityColumn: "csv_activity_column", timestampColumn: "csv_timestamp_column", leftRelation: "interleavings_left_column", rightRelation: "interleavings_right_column" };
  const field = (key?: string) => (key ? form.fields[key] ?? "" : "").trim() || undefined;
  const wanted: Roles = { caseColumn: field(keys.caseColumn), activityColumn: field((keys as { activityColumn?: string }).activityColumn), timestampColumn: field(keys.timestampColumn) };
  const [leftCsv, rightCsv, relationCsv] = await Promise.all([readCsv(left), readCsv(right), readCsv(relations)]);
  if (!leftCsv || !rightCsv || !relationCsv) return null;
  const leftRoles = rolesOf(leftCsv, wanted), rightRoles = rolesOf(rightCsv, wanted);
  if (!leftRoles.caseColumn || !rightRoles.caseColumn || !leftRoles.timestampColumn || !rightRoles.timestampColumn) return null;
  // Both logs already read alike under the form's names: nothing to change.
  const fits = (roles: Roles) => roles.caseColumn === (wanted.caseColumn ?? "case_id") && roles.timestampColumn === (wanted.timestampColumn ?? "timestamp") &&
    (merge || roles.activityColumn === (wanted.activityColumn ?? "activity"));
  if (fits(leftRoles) && fits(rightRoles)) return null;
  const leftFile = renamed(left, leftCsv, leftRoles), rightFile = renamed(right, rightCsv, rightRoles);
  if (!leftFile || !rightFile) return null;
  // The relation table's columns: the form's, else the ones named like each log's case column, else pm4py's pair.
  const relationNames = relationCsv.names;
  const named = (key: string) => { const value = field(key); return value && relationNames.includes(value) ? value : undefined; };
  const pair = relationColumnPair(relationNames);
  const leftRelation = named(keys.leftRelation) ?? (relationNames.includes(leftRoles.caseColumn) ? leftRoles.caseColumn : pair?.[0]);
  let rightRelation = named(keys.rightRelation) ?? (relationNames.includes(rightRoles.caseColumn) && rightRoles.caseColumn !== leftRelation ? rightRoles.caseColumn : undefined);
  rightRelation ??= relationNames.find((name) => name !== leftRelation) ?? pair?.[1];
  if (!leftRelation || !rightRelation) return null;
  const fields: Record<string, string> = { ...form.fields, [keys.caseColumn]: "case_id", [keys.timestampColumn]: "timestamp", [keys.leftRelation]: leftRelation, [keys.rightRelation]: rightRelation };
  if (!merge) fields[(keys as { activityColumn: string }).activityColumn] = "activity";
  const describe = (name: string, roles: Roles) => `${name}: case “${roles.caseColumn}”${roles.activityColumn ? `, activity “${roles.activityColumn}”` : ""}, time “${roles.timestampColumn}”`;
  const summary = `Read ${describe(left.name, leftRoles)}; ${describe(right.name, rightRoles)}; related cases from “${leftRelation}” and “${rightRelation}” of ${relations.name}.`;
  return { form: { ...form, fields }, left: leftFile, right: rightFile, summary };
}
