// Round LM-C132: several rows for one step.
//
// A settlement report (Amazon's, a payment provider's) has a row for each amount of a booking, an ERP's export one for each
// item a step was done for: "Order" twice in the same second, once with the price and once with the fee. Each row was an
// event, so every step seemed to loop to itself and the waits between steps were half zeros. How many rows there are is
// said, and one click reads those of a step as one event, its amounts added up and its other values listed (case-lines.ts).
import { csvHeaderNames, csvRecords } from "./app-logic";
import { gatheredLineSlices } from "./case-lines";
import { forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { rowHash } from "./row-hash";
import { inSlices } from "./slices";

/** The log's columns by their role ("caseColumn": "order-id"), empty where it has none. */
export type StepRoles = Partial<Record<string, string>>;
export interface StepLines { again: number; rows: number; days: boolean }

/** Rows are gathered in memory; a bigger file is left as it is. Round OV: a city's inspections, a row for each violation, are 85 to 130 MB. */
export const MOST_LINE_BYTES = 192 * 2 ** 20;
/** The part of the rows that must be of a step told already: a few may be two scans in one second. */
const ENOUGH = 0.1;
const JOIN = "\u0001";

/** Where the columns that make a row one step's are, the case, step and time first, or null where one of these is missing. Two people's rows are two steps. */
function places(names: readonly string[], { caseColumn, activityColumn, timestampColumn, ...others }: StepRoles): number[] | null {
  const at = (name: string | undefined) => name ? names.indexOf(name) : -1, must = [caseColumn, activityColumn, timestampColumn].map(at);
  return must.some((index) => index < 0) ? null : [...new Set([...must, ...Object.values(others).map(at).filter((index) => index >= 0)])];
}
const keyOf = (row: readonly string[], at: readonly number[]) => at.map((index) => (row[index] ?? "").trim()).join(JOIN);

/** How many rows tell of a step an earlier row told of, at the same moment and in other words; null where that cannot be said. */
export async function stepLines(file: File, delimiter: string, roles: StepRoles): Promise<StepLines | null> {
  if (file.size > MOST_LINE_BYTES) return null;
  const steps = new Set<number>(), whole = new Set<number>();
  let rows = 0, clock = 0, known = false;
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    const at = places(csvHeaderNames(header, delimiter), roles);
    known = at !== null;
    if (at) for (const record of records) {
      const row = csvHeaderNames(record, delimiter);
      rows++; steps.add(rowHash(keyOf(row, at))); whole.add(rowHash(record));
      if (/\d:\d/.test(row[at[2]] ?? "")) clock++;
    }
  });
  return known ? { again: whole.size - steps.size, rows, days: clock < rows / 2 } : null;
}

export const areStepLines = ({ again, rows }: StepLines): boolean => again > 0 && again >= rows * ENOUGH;

/** Round LM-C133: what a table calls the items of an order, or the lines of a document; round OV: or what an inspection found. */
const ITEM_NAME = /(^|[^a-z])(pos(?:ition|nr)?|item|line|zeile|ebelp|posnr|artikel|article|articulo|articolo|sku|product|produkt|material|part|teil|positie|regel|ligne|linea|pozycja|violation|infraction|deficiency|defect|finding|mangel|befund|verstoss)([^a-z]|$)/;
/** Of these, the ones that number the lines, and name no thing. */
const LINE_NAME = /(^|[^a-z])(pos(?:ition|nr)?|item|line|zeile|ebelp|posnr|positie|regel|ligne|linea|pozycja)([^a-z]|$)/;
const plainName = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), isItemName = (name: string) => ITEM_NAME.test(plainName(name));
/**
 * Round LM-C133: the same of the rows the column picker has read, the step told by the columns in `keys` (the case first);
 * `item`: the column that tells the rows of one step apart, where it is named as the item of an order is; `sure`: they are
 * that, or a good part of the rows are of the same moment, to the minute, as the amounts of a booking are.
 */
export function sampledStepLines(names: readonly string[], rows: readonly (readonly string[])[], keys: readonly string[]): { again: number; rows: number; item: string | null; sure: boolean } | null {
  const at = [...new Set(keys)].map((name) => names.indexOf(name));
  if (rows.length < 10 || at.length < 3 || at.some((index) => index < 0)) return null;
  const steps = new Map<string, Array<readonly string[]>>(), whole = new Set<string>();
  for (const row of rows) {
    if (at.slice(0, 3).some((index) => !(row[index] ?? "").trim())) continue;
    const key = keyOf(row, at), text = row.join(JOIN), own = steps.get(key);
    if (whole.has(text)) continue;
    whole.add(text);
    if (own) own.push(row); else steps.set(key, [row]);
  }
  const several = [...steps.values()].filter((own) => own.length > 1), found = { again: whole.size - steps.size, rows: rows.length, days: false };
  if (!areStepLines(found)) return null;
  const clocked = rows.filter((row) => at.some((index) => /\d:\d\d/.test(row[index] ?? ""))).length >= rows.length * 0.9;
  const item = names.find((name, index) => !at.includes(index) && isItemName(name)
    && several.every((own) => new Set(own.map((row) => (row[index] ?? "").trim())).size === own.length));
  return { again: found.again, rows: found.rows, item: item ?? null, sure: item !== undefined || clocked && found.again >= rows.length * 0.3 };
}

/** Whether a column holds a whole number on each row, another one on each of a step's rows (`key`: where the step is). */
function numbersApart(rows: readonly (readonly string[])[], at: number, key: number): boolean {
  const seen = new Set<string>();
  return rows.every((row) => { const value = (row[at] ?? "").trim(), told = `${row[key]}${JOIN}${value}`; if (!value) return true; if (!/^\d{1,5}$/.test(value) || Number(value) > 200 && Number(value) % 10 || seen.has(told)) return false; seen.add(told); return true; });
}

const COMMA = /^[-+]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
/** The amounts of columns written with a decimal comma as plain numbers ("1.234,50": "1234.50"), so they can be added up and listed. */
export function withPlainDecimals(rows: string[][], columns: number, kept: ReadonlySet<number>): void {
  for (let at = 0; at < columns; at++) {
    if (kept.has(at) || !rows.some((row) => /,\d{1,2}$/.test((row[at] ?? "").trim())) || !rows.every((row) => !(row[at] ?? "").trim() || COMMA.test(row[at].trim()))) continue;
    for (const row of rows) if (row[at]) row[at] = row[at].trim().replace(/^\+/, "").replace(/\./g, "").replace(",", ".");
  }
}

/** The table with the rows of each step as one; `apart` is the file as picked, to go back to. */
export async function fileWithStepLinesTogether(file: File, delimiter: string, roles: StepRoles, apart: File): Promise<File> {
  const rows: string[][] = [];
  let names: string[] = [];
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    names = csvHeaderNames(header, delimiter);
    for (const record of records) rows.push(csvHeaderNames(record, delimiter));
  });
  const at = places(names, roles);
  if (!at) return file;
  withPlainDecimals(rows, names.length, new Set(at));
  // A row without a time or a case is no step's: it stays a row of its own.
  const keyed: string[][] = [], gathered = await inSlices((function* () {
    for (const [index, row] of rows.entries()) {
      while (row.length < names.length) row.push("");
      keyed.push([...row.slice(0, names.length), at.slice(0, 3).every((place) => (row[place] ?? "").trim()) ? keyOf(row, at) : `${JOIN}${index}`]);
      if (index % 20000 === 19999) yield;
    }
    return yield* gatheredLineSlices({ name: "rows", names: [...names, JOIN], rows: keyed }, names.length, new Set(at));
  })());
  // Round LM-C133: which items a step was of ("20, 30") tells cases apart by nothing but their numbers: how many there were does.
  const items = new Set(names.filter((name, index) => !at.includes(index) && LINE_NAME.test(plainName(name)) && numbersApart(keyed, index, names.length))), counted = items.size ? `${[...items][0].trim()} (count)` : "";
  if (counted && !names.includes(counted)) gathered.names[gathered.names.indexOf("rows (count)")] = counted;
  const drop = new Set([gathered.names.indexOf(JOIN), ...[...items].map((name) => gathered.names.indexOf(name))]), cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (row: readonly string[]) => row.filter((_, index) => !drop.has(index)).map(cell).join(delimiter);
  const parts: string[] = [`${line(gathered.names)}\n`];
  await inSlices((function* () { for (let from = 0; from < gathered.rows.length; from += 5000) { parts.push(`${gathered.rows.slice(from, from + 5000).map(line).join("\n")}\n`); yield; } })());
  const written = new File(parts, file.name, { type: file.type, lastModified: file.lastModified });
  const sums = gathered.names.filter((name) => name.endsWith(" (total)")).map((name) => `“${name.slice(0, -8)}”`);
  const added = sums.length > 3 ? `${sums.slice(0, 2).join(", ")} and ${sums.length - 2} more columns are` : sums.length ? `${sums.join(" and ")} ${sums.length > 1 ? "are" : "is"}` : "";
  keepStepsTogether(written, { apart, text: `The rows of one step are read as one event: ${gathered.rows.length.toLocaleString("en-US")} events from ${rows.length.toLocaleString("en-US")} rows.${added ? ` ${added} added up, other values are listed.` : " Values that differ are listed."}` });
  return written;
}
