// Round LM-C101: times counted from a start instead of written as dates.
//
// Data given to researchers says no date of a patient or a student, only how long after the admission or the start of the
// course each thing was: days in the Open University's records ("date": -10), minutes in eICU ("labresultoffset"), and a
// simulation counts from nought ("time": 12.5). Such numbers were read as years of two digits: the log ran to 2049 and
// cases took 93 years. They are put on made-up days here, as times without a day are (csv-clock-times.ts).
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles, looksLikeDate, plannedColumnName } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf, looksLikeTimeOfDay, splitDateTimeColumns, unixTimeUnit } from "./csv-date-time";
import { MADE_UP_DAY } from "./made-up-day";

type Unit = "day" | "hour" | "minute" | "second" | "millisecond";
const MS: Record<Unit, number> = { day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1000, millisecond: 1 };
const NUMBER = /^[-+]?\d+(?:[.,]\d+)?$/, WHOLE = /^[-+]?\d+(?:[.,]0+)?$/;
const number = (value: string) => { const text = value.trim(); return NUMBER.test(text) ? Number(text.replace(",", ".")) : NaN; };

/** How long something took or is allowed, or how old someone is: no point in time. */
const SPAN = /durat|dauer|elapsed|spent|worked|length|(?:^|[^a-z])(?:los|age|alter|wait\p{L}*|lead|cycle|process(?:ing)?|service|setup|handling|total|sum|avg|mean|max|min|open|overdue|late|delay|limit|sla|per|of)(?:[^a-z]|$)/iu;
const UNITS: ReadonlyArray<[Unit, RegExp]> = [
  ["millisecond", /milli|(?:^|[^a-z])ms(?:[^a-z]|$)/i], ["second", /second|sekunde|(?:^|[^a-z])(?:secs?|s)(?:[^a-z]|$)/i], ["minute", /minute|(?:^|[^a-z])mins?(?:[^a-z]|$)|offset$/i],
  ["hour", /hour|stunde|(?:^|[^a-z])hrs?(?:[^a-z]|$)/i], ["day", /(?:^|[^a-z])(?:days?|tage?|jours?|d[ií]as?)(?:[^a-z]|$)|^(?:date|datum)$/i],
];
const UNNAMED = /^(?:t|time|zeit|timestamp|time[ _-]?stamp|clock|event[ _-]?time|sim(?:ulation)?[ _-]?(?:time|clock)|(?:start|end|completion|arrival)[ _-]?time)$/i;

export interface RelativeTimes { columns: Array<{ index: number; name: string; unit: Unit; /** The unit is not named, only supposed. */ supposed: boolean; whole: boolean }>; case: number }

/** The columns that count time from a start, in a table no column of which holds a date; null for any other. */
export function relativeTimes(names: readonly string[], rows: readonly (readonly string[])[]): RelativeTimes | null {
  if (rows.length < 5) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const columns: RelativeTimes["columns"] = [];
  for (const [index, name] of names.entries()) {
    const values = cells[index];
    if (!values.length) continue;
    if (values.filter((value) => looksLikeDate(value) || looksLikeTimeOfDay(value)).length >= values.length * 0.5 || unixTimeUnit(rows as string[][], index) !== null) return null;
    const unit = UNITS.find(([, pattern]) => pattern.test(name.trim()))?.[0] ?? (UNNAMED.test(name.trim()) ? "minute" : undefined);
    if (!unit || SPAN.test(name) || plannedColumnName(name) || values.length < rows.length * 0.5) continue;
    const numbers = values.map(number);
    // Eight digits are a date, five beginning with 4 an Excel one, four in the thousands may be a year.
    if (numbers.some((value) => Number.isNaN(value) || Math.abs(value) >= 1e7) || unit === "day" && (numbers.every((value) => value >= 1900 && value <= 2100) || numbers.every((value) => value >= 36_000 && value <= 60_000))) continue;
    columns.push({ index, name, unit, supposed: !UNITS.some(([, pattern]) => pattern.test(name.trim())), whole: values.every((value) => WHOLE.test(value)) });
  }
  // Round LM-C220: "Event Date 20260901, Event Time 000003", as laboratory and SAP exports write them, are a day and a clock.
  if (!columns.length || splitDateTimeColumns(names, rows as string[][])) return null;
  const caseColumn = guessCsvRoles(names.map((name, at) => columns.some((column) => column.index === at) ? `${name} time` : name), rows as string[][]).caseColumn, caseAt = names.indexOf(caseColumn ?? "");
  if (caseAt < 0) return null;
  // Times go on within the cases, first to last or last to first, and not only from one case to the next.
  const kept = columns.filter(({ index }) => {
    const last = new Map<string, number>();
    let on = 0, back = 0;
    for (const row of rows) { const time = number(row[index] ?? ""), id = row[caseAt] ?? "", before = last.get(id); if (Number.isNaN(time)) continue; if (before !== undefined && time !== before) { if (time > before) on++; else back++; } last.set(id, time); }
    return on + back >= 3 && Math.max(on, back) >= (on + back) * 0.9;
  });
  return kept.length ? { columns: kept, case: caseAt } : null;
}

const read = new WeakMap<File, { columns: RelativeTimes["columns"]; first: number }>();
export function keepRelativeTimes(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The table with those times on made-up days, or null for one that needs none. */
export async function fileWithRelativeTimes(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 1000), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), found = relativeTimes(names, lines.map((row) => csvHeaderNames(row, delimiter)));
  if (!found) return null;
  // The earliest of them all is on the first day.
  let first = Infinity;
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) { const values = csvHeaderNames(record, delimiter); for (const { index, unit } of found.columns) { const time = number(values[index] ?? "") * MS[unit]; if (time < first) first = time; } } });
  if (!Number.isFinite(first)) return null;
  const start = Date.parse(`${MADE_UP_DAY}T00:00:00Z`), days = Math.floor(first / MS.day) * MS.day, onlyDays = found.columns.every(({ unit, whole }) => unit === "day" && whole);
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    if (!row) return record;
    const values = csvHeaderNames(record, delimiter);
    for (const { index, unit } of found.columns) {
      const time = number(values[index] ?? ""), at = new Date(start - days + Math.round(time * MS[unit]));
      if (Number.isNaN(time) || Number.isNaN(at.getTime())) continue;
      const said = at.toISOString();
      values[index] = onlyDays ? said.slice(0, 10) : `${said.slice(0, 10)} ${said.slice(11, said.endsWith(".000Z") ? 19 : 23)}`;
    }
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, { columns: found.columns, first: days / MS.day });
  return written;
}

/** What is said of a table read so, or null. */
export function relativeTimesText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const { columns } = found, one = columns.length === 1, units = [...new Set(columns.map(({ unit }) => `${unit}s`))].join(" and ");
  const day = new Date(`${MADE_UP_DAY}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const what = columns.some(({ supposed }) => supposed) ? `${one ? "counts" : "count"} from a start, in a unit the file does not name: ${one ? "it is" : "they are"} read as ${units}` : `${one ? "counts" : "count"} ${units} from a start`;
  return `${columns.map(({ name }) => `“${name}”`).join(" and ")} ${one ? "holds" : "hold"} no dates but ${what}. The times are put on made-up days from ${day} on${found.first ? ` (day ${found.first.toLocaleString("en-US")})` : ""}: how long things took is right; dates and weekdays mean nothing.`;
}
