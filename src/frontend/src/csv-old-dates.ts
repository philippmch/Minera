// Round LM-C112: dates and times as long-lived systems store them, written as any other table's.
//
// JD Edwards writes 28 September 2025 as "125271" (the century, the year, the day of the year), AS/400 programs as "1250928",
// and both write ten to six in the morning as "55000", without its zero. Windows counts 100 ns from 1601 on, .NET from
// year 1 on, Epic leaves the colon out of "9/28/2025 1431", and in Thailand the year is 2568. None of these columns was
// known as a time, or the log opened in the year 2568; the columns are now written as dates before anything else reads them.
// Round OU: nor were months alone ("022024", "202402", "Feb 2024"), as lenders' and controllers' monthly tables have them.
// Round OV: nor terms, quarters and weeks ("Fall 2024", "WS 2024/25", "Q3 2024", "2024-W35"), as universities and planners have them.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces, looksLikeDateOnly } from "./csv-date-time";
import { midnightDay } from "./csv-day-clocks";
import { spanName } from "./csv-durations";
import { localDates, persianDate, type LocalDates } from "./local-dates";
import { looksLikeLooseTime, monthOf } from "./loose-times";

export type OldDate = "century" | "julian" | "filetime" | "ticks" | "no-colon" | "buddhist" | "clock" | "persian" | "time-first" | "local" | "marked" | "month" | "other-month" | "term";
export interface OldDateColumn { at: number; kind: OldDate; /** Round LM-C131: of "local", the language and how it is read. */ local?: LocalDates }

const DATE_NAME = /dat(?:e|um|a)?s?(?:[^a-z]|$)|date|datum|fecha|dato(?:[^a-z]|$)|(?:^|[^a-z])(?:dt|day|tag)(?:[^a-z]|$)|(?:upmj|trdj|dgj|drqj|addj|ivd)$/i;
const TIME_NAME = /time|tim$|uhrzeit|zeit(?:[^a-z]|$)|hora|heure|tijd|(?:^|[^a-z])tm(?:[^a-z]|$)|(?:tday|upmt)$|^(?:[a-z]{2})?(?:rg|tr|lm|ch)tm$/i;
const SPAN_NAME = /delay|elapsed|durat|dauer|spent|worked|minutes|hours|total|sum|wait|lead|cycle|setup|handl/i;
const MOMENT_NAME = /time|date|stamp|ticks|zeit|datum|created|modified|updated|changed|occurred|logged|when|(?:^|[_ a-z])(?:at|on)$/i;
const ID_NAME = /(?:^|[^a-z])(?:id|key|no|nr|number)$|[a-z]I[Dd]$/;

/** Round OU: which month a row is of. */
const MONTH_NAME = /(?:^|[^a-z])(?:month|period|monat|periode|berichtsmonat|mois|mes|mese|maand|as ?of|ym|yyyymm|mmyyyy)(?:[^a-z]|$)|year ?month|month ?(?:year|end)|monthly/;

/** Round OV: a term, a quarter or a week, the year last or first; and the term somebody began in or is to finish by, which is not when a row is of. */
const SEASONS: readonly [RegExp, number][] = [[/^(?:winter|wi)$/, 1], [/^(?:spring|spr|sp)$/, 3], [/^(?:summer|sum|su)(?: ?(?:1|i|a|session))?$/, 6], [/^(?:summer|sum|su) ?(?:2|ii|b)$/, 7], [/^(?:fall|fa|autumn|aut|au|michaelmas)$/, 9], [/^(?:hilary|lent)$/, 1], [/^(?:trinity|easter)$/, 4]];
const TERM_OF_CASE = /admi[ts]|cohort|catalog|enter|entry|start|begin|first|matric|graduat|expected|planned|target|last/;
/** Round OV: "WS 2024/25" begins in October 2024 and "SS 2025" in April, "HS24" and "FS25" of Switzerland in September and February. */
const GERMAN_TERMS: Record<string, number> = { ws: 10, wise: 10, wintersemester: 10, ss: 4, sose: 4, sommersemester: 4, hs: 9, herbstsemester: 9, fs: 2, "frühjahrssemester": 2, "frühlingssemester": 2 };
const fullYear = (text: string) => Number(text) + (text.length === 2 ? 2000 : 0);
function firstOfTerm(value: string): string | null {
  const text = value.trim().toLowerCase().replace(/[\s_]+/g, " ");
  const quarter = /^(?:q([1-4])[ /'-]*((?:19|20)\d\d)|((?:19|20)\d\d)[ /-]*q([1-4]))$/.exec(text);
  if (quarter) return day(Number(quarter[2] ?? quarter[3]), 3 * Number(quarter[1] ?? quarter[4]) - 2, 1);
  const week = /^(?:((?:19|20)\d\d)[ -]?(?:w|kw|wk|week)[ -]?(\d{1,2})|(?:w|kw|wk|week)[ -]?(\d{1,2})[ /-]+((?:19|20)\d\d))$/.exec(text);
  if (week) {
    // The first week of a year is the one its 4th of January is in; it begins on a Monday.
    const year = Number(week[1] ?? week[4]), of = Number(week[2] ?? week[3]), fourth = new Date(Date.UTC(year, 0, 4)), weekday = (fourth.getUTCDay() + 6) % 7;
    return of < 1 || of > 53 ? null : new Date(Date.UTC(year, 0, 4 - weekday + 7 * (of - 1))).toISOString().slice(0, 10);
  }
  const german = /^(\p{L}+)[ .-]*((?:19|20)?\d\d)(?:[/-](?:19|20)?\d\d)?$/u.exec(text), begins = german && Object.hasOwn(GERMAN_TERMS, german[1]) ? GERMAN_TERMS[german[1]] : undefined;
  if (german && begins) return day(fullYear(german[2]), begins, 1);
  const last = /^(\p{L}+(?: ?(?:session|[12ab]|ii?))?)(?: (?:term|semester|quarter))?,?[ '/-]*((?:19|20)\d\d|(?<=')\d\d)$/u.exec(text), first = last ? null : /^((?:19|20)\d\d)[ /-]*(\p{L}+(?: ?(?:session|[12ab]|ii?))?)(?: (?:term|semester|quarter))?$/u.exec(text);
  const name = last?.[1] ?? first?.[2], month = name === undefined ? undefined : SEASONS.find(([season]) => season.test(name))?.[1];
  return month === undefined ? null : day(fullYear(last?.[2] ?? first![1]), month, 1);
}

const spacedName = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();

const two = (value: number) => String(value).padStart(2, "0");
const day = (year: number, month: number, date: number): string | null => {
  const at = new Date(Date.UTC(year, month - 1, date));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === date ? `${year}-${two(month)}-${two(date)}` : null;
};
/** Ticks of 100 ns since the epoch, as a date and a time. */
const moment = (ticks: bigint): string => new Date(Number(ticks / 10_000n)).toISOString().replace("T", " ").replace(/(?:\.000)?Z$/, "");

/** Round OU: the first day of the month "022024", "2024-02", "Feb 2024" or "Feb-24". */
function firstOfMonth(value: string): string | null {
  const last = /^(0[1-9]|1[0-2])[./ -]?((?:19|20)\d\d)$/.exec(value), first = last ? null : /^((?:19|20)\d\d)[./ M-]?(0[1-9]|1[0-2])$/.exec(value), named = last ?? first ? null : /^(\p{L}{3,9})\.?[ '/-]*((?:19|20)?\d\d)$/u.exec(value);
  if (named) { const month = monthOf(named[1]); return month ? day(Number(named[2]) + (named[2].length === 2 ? 2000 : 0), month, 1) : null; }
  return last ? day(Number(last[2]), Number(last[1]), 1) : first && day(Number(first[1]), Number(first[2]), 1);
}

const READ: Record<Exclude<OldDate, "local">, (value: string) => string | null> = {
  century: (value) => { const found = /^([01])(\d\d)(\d\d)(\d\d)(?:\.0+)?$/.exec(value); return found && day(1900 + 100 * Number(found[1]) + Number(found[2]), Number(found[3]), Number(found[4])); },
  julian: (value) => {
    const found = /^(1\d\d)([0-3]\d\d)(?:\.0+)?$/.exec(value), of = Number(found?.[2]);
    if (!found || of < 1) return null;
    const at = new Date(Date.UTC(1900 + Number(found[1]), 0, of));
    return at.getUTCFullYear() === 1900 + Number(found[1]) ? at.toISOString().slice(0, 10) : null;
  },
  // From 1990 to 2050, so that an identifier of as many digits is seldom taken for one.
  filetime: (value) => /^1[23]\d{16}$/.test(value) ? `${moment(BigInt(value) - 116_444_736_000_000_000n)}Z` : null,
  ticks: (value) => /^6[2-4]\d{16}$/.test(value) ? moment(BigInt(value) - 621_355_968_000_000_000n) : null,
  // Round LM-C113: an airline's "05SEP25 0900" and "20250905 1405" as well.
  "no-colon": (value) => {
    const found = /^(\d{1,4}([/.-])\d{1,2}\2\d{1,4}|\d{1,2}[ -]?[a-z]{3}[ -]?(?:\d{4}|\d{2})|(?:19|20)\d{6})[ /]+([01]\d|2[0-3])([0-5]\d)([0-5]\d)?(Z?)$/i.exec(value);
    if (!found) return null;
    const [, date, , hour, minute, second, zone] = found, clock = `${hour}:${minute}${second ? `:${second}` : ""}`, digits = /^(\d{4})(\d\d)(\d\d)$/.exec(date), named = /^(\d{1,2})[ -]?([a-z]{3})[ -]?(\d+)$/i.exec(date);
    const read = digits ? day(Number(digits[1]), Number(digits[2]), Number(digits[3])) : named ? monthOf(named[2]) ? day(Number(named[3]) + (named[3].length === 2 ? 2000 : 0), monthOf(named[2]), Number(named[1])) : null : date;
    return read && `${read} ${clock}${zone && (digits || named) ? "Z" : ""}`;
  },
  buddhist: (value) => {
    const last = /^(\d{1,2})([/.-])(\d{1,2})\2(25[4-9]\d|26[0-3]\d)(?=$|[ T,])/.exec(value), first = last ? null : /^(25[4-9]\d|26[0-3]\d)([/.-])(\d{1,2})\2(\d{1,2})(?=$|[ T])/.exec(value);
    const found = last ?? first, date = last ? day(Number(last[4]) - 543, Number(last[3]), Number(last[1])) : first && day(Number(first[1]) - 543, Number(first[3]), Number(first[4]));
    return found && date ? date + value.slice(found[0].length).replace(/^,/, "").replace(/ *(?:น\.?)$/, "") : null;
  },
  persian: persianDate,
  month: firstOfMonth,
  "other-month": (value) => firstOfMonth(value)?.slice(0, 7) ?? null,
  term: firstOfTerm,
  // Round LM-C133: "08:57:29 CET 2025-03-03", as Automation Anywhere's audit log has it.
  "time-first": (value) => { const found = /^(\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?(?: ?[AP]M)?)(?: ([A-Z]{3,5}|[+-]\d\d:?\d\d))?,? (\d{4}-\d\d?-\d\d?|\d\d?([/.-])\d\d?\4\d{4})$/i.exec(value); return found && `${found[3]} ${found[1]}${found[2] ? ` ${found[2]}` : ""}`; },
  // Round LM-C135: "03-Mar-25 A", as Primavera marks the dates that are no longer a plan, and "03-Mar-25*" one that is held.
  marked: (value) => /^(\d{1,2}[-/ .](?:\d{1,2}|[a-z]{3})[-/ .]\d{2,4}(?: \d{1,2}:\d\d(?: ?[AP]M)?)?)(?: ?A|\*)?$/i.exec(value)?.[1] ?? null,
  clock: (value) => {
    if (!/^\d{1,6}(?:\.0+)?$/.test(value)) return null;
    const digits = value.replace(/\..*/, "").padStart(6, "0"), hour = Number(digits.slice(0, 2));
    return hour < 24 && Number(digits.slice(2, 4)) < 60 && Number(digits.slice(4)) < 60 ? `${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4)}` : null;
  },
};
/** A date no one has filled in yet, as these systems write it. */
const EMPTY = /^0+(?:\.0+)?$/;

/** The value as any other table would write it; an unset date is empty, and a value of another kind stays. */
export const oldDate = (value: string, kind: OldDate, local?: LocalDates): string => {
  const text = value.trim();
  if (kind === "local") return local?.read(text) ?? value;
  return kind !== "clock" && EMPTY.test(text) ? "" : READ[kind](text) ?? value;
};

/** The columns whose values are such dates or times; a name has to say so where the digits could be anything. */
export function oldDateColumns(names: readonly string[], rows: readonly (readonly string[])[]): OldDateColumn[] {
  if (rows.length < 3) return [];
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const most = (values: readonly string[], is: (value: string) => boolean) => values.length >= 3 && values.filter(is).length >= values.length * 0.98;
  const all = names.flatMap((name, at): OldDateColumn[] => {
    const values = cells[at].filter((value) => !EMPTY.test(value)), reads = (kind: Exclude<OldDate, "local">) => most(values, (value) => READ[kind](value) !== null);
    if (reads("buddhist")) return [{ at, kind: "buddhist" }];
    if (reads("no-colon")) return [{ at, kind: "no-colon" }];
    if (values.some((value) => /\d(?: A|\*)$/.test(value)) && reads("marked")) return [{ at, kind: "marked" }];
    if (reads("persian")) return [{ at, kind: "persian" }];
    if (reads("time-first") && !values.every((value) => looksLikeDate(value))) return [{ at, kind: "time-first" }];
    // Round LM-C131: "3 мар. 2025 г., 08:12", where the readers of the western languages leave some or all of a column.
    const readable = values.filter((value) => looksLikeDate(value) || looksLikeLooseTime(value)).length, local = values.length >= 3 && readable < values.length ? localDates(values) : null;
    if (local && values.filter((value) => local.read(value) !== null).length > readable) return [{ at, kind: "local", local }];
    if (MOMENT_NAME.test(name) && !ID_NAME.test(name)) for (const kind of ["filetime", "ticks"] as const) if (reads(kind)) return [{ at, kind }];
    if (!DATE_NAME.test(name) || SPAN_NAME.test(name)) return [];
    // An amount of seven digits is seldom a day of this century in every row.
    if (reads("century")) return [{ at, kind: "century" }];
    // "121225" is Christmas of 2012 as well; one day past the twelfth month tells that no month is written.
    if (reads("julian") && values.some((value) => Number(value.slice(2, 4)) > 12 || Number(value.slice(2, 4)) < 1 || Number(value.slice(4, 6)) > 31 || Number(value.slice(4, 6)) < 1)) return [{ at, kind: "julian" }];
    return [];
  });
  // Round OU: months say when only where no column says it better.
  if (!all.length && !names.some((_, at) => cells[at].length >= rows.length * 0.2 && most(cells[at], looksLikeDate))) {
    const months = names.flatMap((name, at): OldDateColumn[] => MONTH_NAME.test(spacedName(name)) && !SPAN_NAME.test(name) && cells[at].length >= rows.length * 0.9 && new Set(cells[at]).size > 1 && most(cells[at], (value) => READ.month(value) !== null) ? [{ at, kind: "month" }] : []);
    // The others ("Maturity date" 082053, a loan's "Zero balance effective date") stay months, written "2053-08": as numbers they went from 12,024 to 122,053, and none of them is when the row is of.
    if (months.length) return [...months.slice(0, 1), ...names.flatMap((name, at): OldDateColumn[] => {
      const values = cells[at].filter((value) => !EMPTY.test(value));
      return at !== months[0].at && !SPAN_NAME.test(name) && !ID_NAME.test(name) && (DATE_NAME.test(name) || MONTH_NAME.test(spacedName(name))) && values.length > 0 && values.every((value) => READ.month(value) !== null) ? [{ at, kind: "other-month" }] : [];
    })];
  }
  // Round OV: a term, a quarter or a week the same way. The one its name says it of, not the term each student came in.
  if (!all.length && !names.some((_, at) => cells[at].length >= rows.length * 0.2 && most(cells[at], looksLikeDate))) {
    const terms = names.flatMap((_, at) => cells[at].length >= rows.length * 0.9 && new Set(cells[at]).size > 1 && most(cells[at], (value) => READ.term(value) !== null) ? [at] : []);
    if (terms.length) return [{ at: terms.find((at) => !TERM_OF_CASE.test(spacedName(names[at]))) ?? terms[0], kind: "term" }];
  }
  const days = all.some(({ kind }) => kind === "century" || kind === "julian") || names.some((_, at) => most(cells[at], (value) => looksLikeDateOnly(midnightDay(value) ?? value)));
  if (!days) return all;
  // "80512" for twelve past eight: a clock that lost its zero. Four digits at most are hours and minutes, which csv-day-clocks reads.
  const clocks = names.flatMap((name, at): OldDateColumn[] => TIME_NAME.test(name) && !SPAN_NAME.test(name) && !spanName(name) && !all.some((column) => column.at === at)
    && most(cells[at], (value) => READ.clock(value) !== null) && cells[at].filter((value) => value.replace(/\..*/, "").length >= 5).length >= cells[at].length * 0.5
    && cells[at].some((value) => value.replace(/\..*/, "").length < 6) ? [{ at, kind: "clock" }] : []);
  // Round LM-C113: SQL Server Agent writes how long a step ran the same way: "1212" is twelve minutes and twelve seconds.
  const ran = names.findIndex((name) => /^run_duration$/i.test(name.trim()));
  if (ran >= 0 && clocks.some(({ at }) => /^run_time$/i.test(names[at].trim())) && cells[ran].length && cells[ran].every((value) => READ.clock(value) !== null)) clocks.push({ at: ran, kind: "clock" });
  return [...all, ...clocks];
}

const read = new WeakMap<File, { columns: string[]; kind: OldDate; example: [string, string]; language?: string }>();
export function keepOldDates(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with such columns as dates and times, or null for one that has none. */
export async function fileWithOldDates(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = oldDateColumns(names, rows);
  if (!found.length) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
    if (!index) return record;
    const values = csvHeaderNames(record, delimiter);
    for (const { at, kind, local } of found) if (values[at]) values[at] = oldDate(values[at], kind, local);
    return values.map(cell).join(delimiter);
  }).join("\n") + "\n");
  const [{ at, kind, local }] = found, example = rows.map((row) => (row[at] ?? "").trim()).find((value) => value && !EMPTY.test(value))!;
  read.set(written, { columns: found.filter((column) => column.kind === kind && !/^run_duration$/i.test(names[column.at].trim())).map((column) => names[column.at]), kind, example: [example, oldDate(example, kind, local)], ...(local ? { language: local.language } : {}) });
  return written;
}

const HOW: Record<OldDate, string> = {
  century: "dates with the century in front, as AS/400 programs write them",
  julian: "dates by the day of the year, as JD Edwards writes them",
  filetime: "times as Windows counts them",
  ticks: "times as .NET counts them",
  "no-colon": "times without a colon",
  buddhist: "years of the Buddhist calendar",
  clock: "times of day without their leading zeros",
  marked: "dates with a mark behind them, as Primavera writes them",
  persian: "dates of the Persian calendar",
  "time-first": "times with the time of day ahead of the date",
  local: "dates",
  month: "months, each read as its first day",
  "other-month": "months",
  term: "terms, quarters or weeks, each read as its first day",
};
/** What is said of a table read so, or null. */
export function oldDatesText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const shown = found.columns.slice(0, 4).map((name) => `“${name}”`), more = found.columns.length - shown.length;
  return `${more ? `${shown.join(", ")} and ${more} more` : shown.join(", ").replace(/, ([^,]*)$/, " and $1")} ${found.columns.length === 1 ? "holds" : "hold"} ${found.language ? `dates as they are written in ${found.language}` : HOW[found.kind]}: “${found.example[0]}” is read as ${found.example[1]}.`;
}
