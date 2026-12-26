// Round LM-C102: dates kept in pieces, the year, the month and the day in columns of their own.
//
// Statistics offices, airlines, sensors and data warehouses write "2013, 1, 1" under "year, month, day" (or "Jahr, Monat,
// Tag"), often with the hour and minute beside it, and registers of careers and yearly panels hold a year alone. None of
// these is a date by itself: such a table opened without times, its steps in the order of the rows. The pieces are put
// together here; a month, a quarter, a week or a year without a day is read as its first day.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles, looksLikeDate } from "./csv-column-guess";
import { excelSerialColumn, fileRewrittenInPieces, looksLikeTimeOfDay, unixTimeUnit, writtenTimeColumn } from "./csv-date-time";
import { dayClocks } from "./csv-day-clocks";

type Piece = "year" | "quarter" | "month" | "week" | "day" | "hour" | "minute" | "second";
/** The words for each piece; what is left of the column's name ("start" of "start_year") says which pieces belong together. */
const WORDS: ReadonlyArray<[Piece, string]> = [
  ["day", "day[ _-]?(?:of|in)[ _-]?(?:the[ _-]?)?month|dayofmonth|dom|day|tag|jour|d[ií]a|dag|giorno|dzien|päivä"],
  ["month", "month[ _-]?(?:of[ _-]?year|number|num|no|nr|name)?|monat|mois|mes|m[êe]s|maand|mese|månad|måned|miesiac"],
  ["year", "year|yr|yyyy|jahr|ann[ée]e|año|ano|jaar|anno|år|rok|vuosi"],
  ["quarter", "quarter|qtr|quartal|trimestre|kwartaal"], ["week", "(?:iso[ _-]?)?week[ _-]?(?:of[ _-]?year|number|num|no|nr)?|kalenderwoche|kw|semaine|semana"],
  ["hour", "hour|hr|hh|stunde|heure|hora|uur"], ["minute", "minute|min|mi"], ["second", "second|sec|ss|sekunde"],
];
const PIECES = WORDS.map(([piece, words]) => [piece, new RegExp(`(?<![\\p{L}])(?:${words})(?![\\p{L}])`, "iu")] as const);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FOREIGN: Record<string, number> = { mär: 3, mrz: 3, mai: 5, okt: 10, dez: 12, janv: 1, fév: 2, fev: 2, avr: 4, avril: 4, juin: 6, juil: 7, aoû: 8, déc: 12, ene: 1, abr: 4, ago: 8, dic: 12, set: 9, out: 10, mrt: 3, mei: 5, maj: 5, gen: 1, mag: 5, giu: 6, lug: 7, ott: 10 };
const RANGE: Record<Piece, [number, number]> = { year: [1800, 2200], quarter: [1, 4], month: [1, 12], week: [1, 53], day: [1, 31], hour: [0, 24], minute: [0, 59], second: [0, 60] };

/** A piece's number, NaN for a text that is none: "03", "3.0" (pandas beside gaps), "March", "Q2", "KW 14". */
export function pieceNumber(value: string, piece: Piece): number {
  const text = value.trim().toLowerCase();
  let found = NaN;
  if (/^\d{1,4}(?:\.0+)?$/.test(text)) found = Number(text);
  else if (piece === "month") { const name = /^(\p{L}{3,})\.?$/u.exec(text)?.[1] ?? ""; found = (FOREIGN[name.slice(0, 5)] ?? FOREIGN[name.slice(0, 4)] ?? FOREIGN[name.slice(0, 3)] ?? MONTHS.indexOf(name.slice(0, 3)) + 1) || NaN; }
  else if (piece === "quarter") found = Number(/^q\s?([1-4])$/.exec(text)?.[1] ?? NaN);
  else if (piece === "week") found = Number(/^(?:w|kw|week|woche)\s?(\d{1,2})$/.exec(text)?.[1] ?? NaN);
  return found >= RANGE[piece][0] && found <= RANGE[piece][1] ? found : NaN;
}

/** The day (and time) the pieces say, or null where they say none ("31 February"). */
export function dateOfPieces(pieces: Partial<Record<Piece, number>>): string | null {
  const { year, quarter, month, week, day, hour, minute, second } = pieces;
  if (year === undefined || Number.isNaN(year)) return null;
  let time: number;
  if (week !== undefined && month === undefined) { const fourth = Date.UTC(year, 0, 4); time = fourth + ((week - 1) * 7 - (new Date(fourth).getUTCDay() + 6) % 7) * 86_400_000; }
  else {
    const of = month ?? (quarter === undefined ? 1 : quarter * 3 - 2);
    time = Date.UTC(year, of - 1, day ?? 1);
    if (new Date(time).getUTCMonth() !== of - 1) return null;
  }
  if (Number.isNaN(time)) return null;
  time += ((hour ?? 0) * 60 + (minute ?? 0)) * 60_000 + (second ?? 0) * 1000;
  const said = new Date(time).toISOString();
  return hour === undefined ? said.slice(0, 10) : `${said.slice(0, 10)} ${said.slice(11, 19)}`;
}

export interface DateParts { /** The new column's name. */ name: string; /** The columns it is made of. */ pieces: Array<{ piece: Piece; index: number }> }

/** What a name is beside its piece: "start" of "start_year"; null for a name of no piece or of two ("day of week"). */
function pieceOf(name: string): { piece: Piece; stem: string } | null {
  const plain = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
  if (/week[ -]?day|day[ -]?of[ -]?(?:the[ -]?)?(?:week|year)|wochentag|birth|geburt|naissance|model|fiscal[ -]?day/i.test(plain)) return null;
  for (const [piece, pattern] of PIECES) {
    const match = pattern.exec(plain);
    if (match) return { piece, stem: `${plain.slice(0, match.index)} ${plain.slice(match.index + match[0].length)}`.replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase() };
  }
  return null;
}

/** The dates kept in pieces in a table, or null where it has none or has the same dates whole. */
export function dateParts(names: readonly string[], rows: readonly (readonly string[])[]): DateParts[] | null {
  if (rows.length < 5) return null;
  const groups = new Map<string, Map<Piece, number>>();
  for (const [index, name] of names.entries()) {
    const found = pieceOf(name);
    if (!found) continue;
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    if (values.length < rows.length * 0.2 || values.filter((value) => !Number.isNaN(pieceNumber(value, found.piece))).length < values.length * 0.98) continue;
    const group = groups.get(found.stem) ?? new Map<Piece, number>();
    if (!group.has(found.piece)) group.set(found.piece, index);
    groups.set(found.stem, group);
  }
  const whole = names.flatMap((_, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
    return values.length >= rows.length * 0.2 && (values.filter(looksLikeDate).length >= values.length * 0.8 || /time|date|stamp|datum|zeit/i.test(names[at]) && (unixTimeUnit(rows as string[][], at) !== null || excelSerialColumn(rows as string[][], at) || writtenTimeColumn(rows as string[][], at))) ? [at] : [];
  });
  const clock = names.some((_, at) => { const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); return values.length >= rows.length * 0.5 && values.filter(looksLikeTimeOfDay).length >= values.length * 0.9; });
  const found: DateParts[] = [];
  for (const [stem, group] of groups) {
    if (!group.has("year")) continue;
    const day = group.has("day") && group.has("month"), pieces: DateParts["pieces"] = [];
    // A year alone, or with the month, says when only where nothing says it better.
    if (!day && whole.length) continue;
    for (const piece of ["year", ...(group.has("month") ? ["month", "day"] : group.has("week") ? ["week"] : ["quarter"])] as Piece[]) if (group.has(piece) && (piece !== "day" || day)) pieces.push({ piece, index: group.get(piece)! });
    if (!day && !goesOn(names, rows, pieces)) continue;
    const dates = rows.map((row) => dateOfPieces(Object.fromEntries(pieces.map(({ piece, index }) => [piece, pieceNumber(row[index] ?? "", piece)]))));
    if (dates.filter(Boolean).length < rows.length * 0.2) continue;
    // The times of day of airlines and mainframes ("517" for 05:17) go with the day, before its hour.
    const clocks = day && (clock || dayClocks([...names, "date"], rows.map((row, at) => [...names.map((_, index) => row[index] ?? ""), dates[at] ?? ""]))?.clocks.length);
    // Pieces of a date the table has whole as well ("order_date, year, month, day") say nothing new.
    if (whole.some((at) => rows.filter((row, index) => { const text = (row[at] ?? "").trim(); return dates[index] !== null && (text.startsWith(dates[index]!) || !/^\d{4}-/.test(text)); }).length >= rows.length * 0.5 && !clocks)) continue;
    if (day && !clocks) for (const piece of ["hour", "minute", "second"] as const) { if (!group.has(piece)) break; pieces.push({ piece, index: group.get(piece)! }); }
    const plain = !stem ? "date" : /(?:^| )(?:date|datum|fecha)$/.test(stem) ? stem : `${stem} date`, taken = (name: string) => names.some((other) => other.trim().toLowerCase() === name);
    found.push({ name: taken(plain) ? `${plain} (${pieces.map(({ piece }) => piece).join(", ")})` : plain, pieces });
  }
  return found.length ? found : null;
}

/** Whether years (and their months, quarters or weeks) go on within the cases, as when things happened does; a model's or a birth's year stays. */
function goesOn(names: readonly string[], rows: readonly (readonly string[])[], pieces: DateParts["pieces"]): boolean {
  const own = new Set(pieces.map(({ index }) => index));
  const caseAt = names.indexOf(guessCsvRoles(names.map((name, at) => own.has(at) ? `${name} time` : name), rows as string[][]).caseColumn ?? "");
  if (caseAt < 0 || own.has(caseAt)) return false;
  const last = new Map<string, string>();
  let on = 0, back = 0;
  for (const row of rows) {
    const id = row[caseAt] ?? "", date = dateOfPieces(Object.fromEntries(pieces.map(({ piece, index }) => [piece, pieceNumber(row[index] ?? "", piece)]))), before = last.get(id);
    if (!date) continue;
    if (before !== undefined && before !== date) { if (date > before) on++; else back++; }
    last.set(id, date);
  }
  return on + back >= 3 && Math.max(on, back) >= (on + back) * 0.9;
}

const read = new WeakMap<File, Array<{ name: string; from: string[]; first: Piece | null; example: string }>>();
export function keepDateParts(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with such dates in one column each, in the place of their years, or null for one that needs none. */
export async function fileWithDateParts(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = dateParts(names, rows);
  if (!found) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const gone = new Set(found.flatMap(({ pieces }) => pieces.map(({ index }) => index)));
  const dateOf = (values: readonly string[], { pieces }: DateParts) => {
    const said = pieces.map(({ piece, index }) => [piece, pieceNumber(values[index] ?? "", piece)] as const);
    // Without its hour a row still has its day.
    return dateOfPieces(Object.fromEntries(said.filter(([piece, number]) => !Number.isNaN(number) || !["hour", "minute", "second"].includes(piece)))) ?? "";
  };
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, delimiter), kept: string[] = [];
    for (let index = 0; index < Math.max(values.length, names.length); index++) {
      const parts = found.find(({ pieces }) => pieces[0].index === index);
      if (parts) kept.push(row ? dateOf(values, parts) : parts.name);
      else if (!gone.has(index) && index < values.length) kept.push(values[index]);
    }
    return kept.map(cell).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, found.map((parts) => {
    const last = parts.pieces[parts.pieces.length - 1].piece;
    return { name: parts.name, from: parts.pieces.map(({ index }) => names[index]), first: last === "year" || last === "month" || last === "quarter" || last === "week" ? last : null, example: rows.map((row) => dateOf(row, parts)).find(Boolean) ?? "" };
  }));
  return written;
}

/** What is said of a table read so, or null. */
export function datePartsText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const list = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ").replace(/, ([^,]*)$/, " and $1");
  return found.map(({ name, from, first, example }) => from.length === 1
    ? `The only times are the years in “${from[0]}”: each is read as its first day (${example}).`
    : `${list(from)} are read together as “${name}” (${example})${first ? `, each ${first} as its first day` : ""}.`).join(" ");
}
