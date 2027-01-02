// CSV exports often keep the date and the time of day of an event in two
// columns ("Date" 2024-03-01, "Time" 13:45). A log needs one timestamp, so
// the column picker offers the two together: the browser adds a column that
// joins them ("2024-03-01 13:45") and opens the log with it as the timestamp.

import {csvHeaderNames, csvRecords, lastRecordEnd} from "./app-logic";
import {CellRows, DROPPED} from "./csv-cells";
import {markUtf8, utf8TableFile} from "./opened-log-file";
import {zonedTimeText} from "./zoned-times";
import {spanName} from "./csv-durations";
import {looseTimeConverter, wallTime} from "./loose-times";
import {keepText, textPieces} from "./file-text";
import {nextTurn} from "./slices";
import {tableJob} from "./table-jobs";
import {fileRewrittenBy} from "./table-work";
import {followOneAnother, startTitle} from "./csv-step-spans";
import {startNamed} from "./step-durations";

// Round LM-C58: SAP tables write a date as eight digits ("20250422", CDHDR's UDATE) and a time as six ("134338", UTIME).
const COMPACT_DATE = /^((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
const COMPACT_CLOCK = /^([01]\d|2[0-3])([0-5]\d)([0-5]\d)$/;
// Round LM-C143: and as offices write one, without a colon ("0812"; "812" where Excel dropped the zero).
const SHORT_CLOCK = /^(\d|[01]\d|2[0-3])([0-5]\d)$/;
// Round LM-C143: "Mon 03/03/2025", "Mo, 03.03.2025", "Monday, March 3, 2025": the weekday says nothing the date does not.
const WEEKDAY_AHEAD = /^\p{L}{2,12}\.?,?\s+(?=\S)/u;
const withoutWeekday = (value: string): string => { const text = value.trim(); if (looksLikeDateOnly(text)) return text; const rest = text.replace(WEEKDAY_AHEAD, ""); return looksLikeDateOnly(rest) ? rest : text; };
// Round LM-C89: a month by name, as Excel shows a date by itself in English ("5-May-25") and carriers write it: the time
// beside it was taken for the whole timestamp, so no step had a date.
const NAMED_MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE_ONLY = [new RegExp(`^\\d{1,2}[-/ ]${NAMED_MONTH}[-/ ,]+\\d{2,4}$`, "i"), new RegExp(`^${NAMED_MONTH} \\d{1,2},? \\d{4}$`, "i"), /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/, /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/, COMPACT_DATE,
  // Round LM-C139: "03MAR25", as airlines write a day.
  /^\d{1,2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:\d{2}|\d{4})$/i,
  // Round LM-C122: "3. 3. 2025" as Czechs space it, "2025. 3. 3." and "2025年3月3日", beside a column with the time of day.
  /^\d{1,2}\. \d{1,2}\. ?\d{4}$/, /^\d{4}\. ?\d{1,2}\. ?\d{1,2}\.$/, /^\d{4}[年년] ?\d{1,2}[月월] ?\d{1,2}[日일]$/];
// Round LM-C105: a time of day in words ("14h05", "14 h 05", "14:05 Uhr", "14h"). "1h30" says as well how
// long something took, so those with an "h" count only under "Heure" or "Hora" (not "Heures", "Horas" worked).
const WORDED_CLOCK = /^([01]?\d|2[0-3])(?:\s?h\s?([0-5]\d)?(?:\s?m(?:in)?)?|:([0-5]\d)\s?(?:uhr|h|hrs?))$/i;
const TIME_OF_DAY = /^\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:\s*[AaPp]\.?[Mm]\.?)?$/;
// Round LM-C146: the half of the day as Spanish ("10:05 a. m."), Greek, Vietnamese, Korean, Chinese and Japanese computers write
// it: the column was no time of day, so every step lay at midnight.
const HALF_BEHIND = /^(\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?)\s*(?:([ap])\.\s?m\.?|([πμ])\.?\s?μ\.?|(SA|CH))$/i, HALF_AHEAD = /^(오전|오후|上午|下午|午前|午後)\s*(\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?)$/;
/** A time of day with its half as "AM" or "PM", other text as it is. */
export function plainClock(value: string): string {
  const text = value.trim(), behind = HALF_BEHIND.exec(text), ahead = behind ? null : HALF_AHEAD.exec(text);
  if (ahead) return `${ahead[2]} ${/오전|上午|午前/.test(ahead[1]) ? "AM" : "PM"}`;
  return behind ? `${behind[1]} ${/^(?:a|π|sa)$/i.test(behind[2] ?? behind[3] ?? behind[4]) ? "AM" : "PM"}` : text;
}

export const looksLikeDateOnly = (value: string): boolean => DATE_ONLY.some(pattern => pattern.test(value.trim()));
export const looksLikeTimeOfDay = (value: string): boolean => TIME_OF_DAY.test(plainClock(value));

/** The value the Timestamp menu uses for "date column + time column". */
export const COMBINED_TIMESTAMP = "\u0000date+time";

/**
 * The joined timestamp: its date column, its time-of-day column and the name the joined column gets. Round LM-C38:
 * `start`, a second pair that says when each step began ("Startdatum"/"Startzeit" beside "Enddatum"/"Endzeit", or
 * "Von" beside "Bis" under one "Datum"), joined the same way and kept as the step's start time.
 */
export interface DateTimeColumns {date: string; time: string; name: string; start?: {date: string; time: string; name: string}}

const fold = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Words of a date or a time-of-day column's name; what is left names what the date or time is of ("Start Date" and
// "Start Time" both "start", "Belegdatum" "beleg", "Datum" and "Uhrzeit" nothing).
// Round LM-C69: and ISDZ beside ISDD, IEDZ beside IEDD (when a confirmed operation began and ended).
// Round LM-C101: and "TRNTIM" beside "TRNDAT", in the six letters an AS/400 has for a name.
// Round LM-C105: "Data inizio" beside "Ora inizio", "Data rozpoczęcia" beside "Godzina rozpoczęcia".
// Round LM-C114: and "MTTRTM" beside "MTTRDT", "RGTM" beside "RGDT", as Infor M3 names its columns.
// Round LM-C146: and "QDATU" beside "QZEIT", when a warehouse task of SAP was confirmed.
// Round LM-C238: and "BWIZT" beside "BWIDT", when a patient was moved (SAP's hospital tables).
const DATE_WORD = /(?<=^bwi)dt$|(?<=^(?:[a-z]{2})?(?:rg|tr|lm|ch))dt$|datu?$|(?:^|[^a-z])data(?:[^a-z]|$)|i[se]dd|^wi_(?:cd|aed|led)$|datum|(?<!up)date|dato|fecha|(?:^|[^a-z])(?:dt|tag|day)(?:[^a-z]|$)/g;
// Round LM-C65: and SAP's ERZET beside ERDAT, AEZET beside AEDAT, CPUTM beside CPUDT.
const TIME_WORD = /(?<=^bwi)zt$|(?<=^(?:[a-z]{2})?(?:rg|tr|lm|ch))tm$|tim$|i[se]dz|^wi_(?:ct|aet|let)$|uhrz(?:eit)?|(?:er|ae)zet|cputm|zeit|time|hora|heure|tijd|clock(?![ _-]?(?:in|out)(?:[^a-z]|$))|godz(?:ina)?|klockslag|klokkesl(?:æt|aet|ett)|kellonaika|(?:^|[^a-z])(?:tm|ora|cas|saat|klo?)(?:[^a-z]|$)/g;
const stem = (name: string, words: RegExp) => fold(name).replace(words, " ").replace(/[^a-z0-9]+/g, " ").replace(/\b(of|der|des|am|um|on|at)\b/g, " ").trim();
// Round LM-C100: and "Iststart Durchf.", "IstStart Uhrz." of SAP's order information system.
// Round LM-C133: and "Clock In", "Clock Out" beside "Clock In Date".
const PAIR_START = /isd[dz]|clock[ _-]?in(?:[^a-z]|$)|(?:^|[^a-z])(?:ist)?(?:start|begin|anfang|inicio|inizio|debut|aanvang|rozpocz)|(?:^|[^a-z])(?:von|from|ab)(?:[^a-z]|$)/;
const PAIR_END = /ied[dz]|clock[ _-]?out(?:[^a-z]|$)|(?:^|[^a-z])(?:ist)?(?:end|finish|complet|stop|schluss|abschluss|fertig|erledigt|zakoncz)|(?:^|[^a-z])(?:bis|to|until|fin|fim|fine|eind|einde)(?:[^a-z]|$)/;
// A plan or a deadline beside the facts ("Fällig am", "Due date", "Planned Start"): not the event's time.
export const PAIR_PLAN = /plan|schedul|target|(?:^|[^a-z])due(?:[^a-z]|$)|expected|deadline|soll|geplant|frist|fallig|faellig|termin|wunsch/;

/** Round LM-C378: what a clock's name says when it says nothing of what it is the time of. */
const ONLY_WHICH = /^(?:(?:actual|ist|real) ?)?(?:start(?:ed)?|begin|began|beginn|end(?:ed)?|ende|finish(?:ed)?|stop(?:ped)?|von|bis|from|to|in|out|actual|ist|real)$/;
/** Words for when a row itself happened, whichever of them its day and its time of day go by. */
const HAPPENED = /^(?:transaction|trans|txn|event|entry|service|record|business|activity|scan)$/;

/** Round LM-C62: a birthday, no step of the process it is recorded in. */
export const BIRTH_NAME = /birth|geburt|geboren|naissance|nacimiento|nascimento|nascita|geboorte|urodzen|(^|[^a-z])(dob|born|geb)([^a-z]|$)/;
/** Round LM-C62: a date something runs out on, ahead of the case as a due date is ("Expiry date", "Valid until"). Round LM-C285: “Validée”, “Validado” and “Validiert” are a step that was done. Round LM-C336: so is a “Warranty return”. */
export const EXPIRY_NAME = /expir|(^|[^a-z])valid(?!at|ad|ier|ees?(?![a-z])|es?(?= *$| (?:le|par)(?![a-z])))|warranty(?![ _-]*(?:returns?|claim|repair|exchange|replacement|visit))|renewal|gultig|ablauf|(^|[^a-z])(?:maturity|statute of limitations?|limitation date|next|nachste[rnms]?|prochaine?|proxim[oa]|prossim[oa]|volgende)([^a-z]|$)/;
/** The day someone began to work here. */
const HIRED = /(?:^|[^a-z])hire[ _-]?date/;
/** From when to when a timetable or a contract holds is this many days apart at the least. */
const HOLDS_DAYS = 28;
/**
 * Round LM-C227: the columns whose dates say nothing of the day a row was on, for all there is a time of day beside them. An emergency
 * room's list has "Date of birth" and "Time": the two were joined, and patients were treated in 1984 for fifty years. Nor do the first
 * and the last day a timetable holds ("start_date" 20250101, "end_date" 20251231) that a trip's lines came to by their calendar.
 */
export function datesOfNoRow(names: readonly string[], rows: readonly (readonly string[])[]): Set<number> {
  const none = new Set(names.flatMap((name, index) => [BIRTH_NAME, EXPIRY_NAME, HIRED].some(says => says.test(fold(name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")))) ? [index] : []));
  const day = (value: string) => { const text = value.trim(), compact = COMPACT_DATE.exec(text); return Date.parse(compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : text); };
  const start = names.findIndex(name => /^start[ _-]?date$/.test(fold(name))), end = names.findIndex(name => /^end[ _-]?date$/.test(fold(name)));
  const both = start < 0 || end < 0 ? [] : rows.filter(row => (row[start] ?? "").trim() && (row[end] ?? "").trim());
  if (both.length > 1 && both.every(row => day(row[end]) - day(row[start]) >= HOLDS_DAYS * 86_400_000)) { none.add(start); none.add(end); }
  return none;
}

/**
 * A column whose sampled values are dates without a time and one whose values are times of day without a date (at
 * least 80% of the filled values each), with the name the joined column gets; null when the file has no such pair.
 * Round LM-C38: each time of day goes with the date of its own name ("Startzeit" with "Startdatum"), else the
 * nearest date before it, a due or planned date last ("Fällig am;Datum;Uhrzeit" joined the due date with the time).
 * Of two pairs, one at a step's start and one at its end, the end is the timestamp and the start is joined too.
 */
export function splitDateTimeColumns(names: readonly string[], rows: readonly string[][]): DateTimeColumns | null {
  const share = (index: number, test: (value: string) => boolean) => {
    const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
    return values.length > 0 && values.filter(test).length >= values.length * 0.8;
  };
  const elsewhere = datesOfNoRow(names, rows), dates = names.flatMap((_, index) => !elsewhere.has(index) && share(index, value => looksLikeDateOnly(withoutWeekday(value))) ? [index] : []);
  // Six digits are a time of day only under a time's name ("UTIME", "Uhrzeit"): an order number looks the same.
  const timeNamed = (index: number) => new RegExp(TIME_WORD.source).test(fold(names[index]));
  const worded = (index: number) => /heure(?!s)|hora(?!s)|(?:^|[^a-z])ora(?:[^a-z]|$)/.test(fold(names[index])) ? WORDED_CLOCK : /^\d+:\d+\s?(?:uhr|h|hrs?)$/i;
  // Four digits, or three, only where they all are: of twenty numbers of anything else some would have more than 59 "minutes".
  const short = (index: number) => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return values.length >= 20 && new Set(values).size > 5 && values.every(value => SHORT_CLOCK.test(value)); };
  const times = names.flatMap((_, index) => !dates.includes(index) && !elsewhere.has(index) && (share(index, looksLikeTimeOfDay) || timeNamed(index) && !spanName(names[index]) && short(index) || timeNamed(index) && share(index, value => COMPACT_CLOCK.test(value) || looksLikeTimeOfDay(value) || worded(index).test(value) && WORDED_CLOCK.test(value))) ? [index] : []);
  // Round LM-C64: "Handle Time 0:54:48" beside "Start 07:19 AM" is how long the call took, not when it was.
  const clocks = times.filter(index => !spanName(names[index]));
  if (clocks.length) times.splice(0, times.length, ...clocks);
  else if (times.length && !times.some(index => share(index, value => /m\.?$/i.test(value)))) return null;
  if (!dates.length || !times.length) return null;
  const plan = (index: number) => PAIR_PLAN.test(fold(names[index]));
  const pairs = times.flatMap(time => {
    const own = stem(names[time], TIME_WORD);
    let best: {date: number; score: number} | null = null;
    for (const date of dates) {
      const of = stem(names[date], DATE_WORD);
      // The same words ("Start Date", "Start Time") above all; a date of other words ("Start Date" for "End Time")
      // only where it is the one date and says nothing of its own beyond them.
      const score = (own && of === own ? 1000 : !own || !of ? 100 : of.split(" ")[0] === own.split(" ")[0] ? 400
        // Round LM-C120: "Start date, Start time, End time": the day it started is the only one there is.
        : dates.length === 1 && PAIR_START.test(fold(names[date])) && PAIR_END.test(fold(names[time])) ? 100
        // Round LM-C378: "Business Date, Start, Finish": a clock that says nothing but which end of the step it is, or that it was the actual one, is of the one day there is.
        : dates.length === 1 && !plan(date) && ONLY_WHICH.test(own) ? 100
        // Round OW: "DATE_OF_SERVICE" and "TRANSACTION_TIME" of a pharmacy's claims, the only day and the only clock of a row.
        : dates.length === 1 && times.length === 1 && HAPPENED.test(own) && HAPPENED.test(of) ? 100 : -1000) - (plan(date) ? 500 : 0)
        + (date < time ? 50 - (time - date) : -(date - time) * 2);
      if (!best || score > best.score) best = {date, score};
    }
    return best && best.score > -500 ? [{date: best.date, time}] : [];
  });
  if (!pairs.length) return null;
  const said = (pair: {date: number; time: number}) => `${fold(names[pair.date])} ${fold(names[pair.time])}`;
  const starts = (pair: {date: number; time: number}) => PAIR_START.test(fold(names[pair.time])) || PAIR_START.test(said(pair)) && !PAIR_END.test(fold(names[pair.time]));
  const ends = (pair: {date: number; time: number}) => PAIR_END.test(fold(names[pair.time])) || PAIR_END.test(said(pair)) && !PAIR_START.test(fold(names[pair.time]));
  const planned = (pair: {date: number; time: number}) => PAIR_PLAN.test(said(pair));
  const facts = pairs.filter(pair => !planned(pair));
  const pool = facts.length ? facts : pairs;
  let main = pool.find(ends) ?? pool.find(pair => !starts(pair)) ?? pool[0];
  let begin = !starts(main) ? pool.find(pair => pair !== main && starts(pair) && pair.time !== main.time) : undefined;
  // Round LM-C186: "Arrival Date, Arrival Time, Departure Date, Departure Time", "Aufnahme Datum … Entlassung Uhrzeit": where
  // the names say too little, the times do.
  if (!begin && new Set(pool.map(pair => pair.time)).size > 1) {
    const whole = pool.map(pair => ({pair, name: `${names[pair.date]} ${names[pair.time]}`})), joined = [...names, ...whole.map(({name}) => name)];
    const cells = rows.map(row => [...names.map((_, index) => row[index] ?? ""), ...whole.map(({pair}) => { const date = (row[pair.date] ?? "").trim(), time = (row[pair.time] ?? "").trim(); return date && time ? joinedDayClock(date, time) : ""; })]);
    // Whatever the rows follow one another by, a case or the bed they are in, says it: which column is the case is guessed later.
    const by = names.filter((_, index) => !dates.includes(index) && !times.includes(index) && new Set(rows.map(row => row[index])).size > 1);
    const span = whole.flatMap(a => whole.map(b => [a, b] as const)).find(([a, b]) => a.pair.time !== b.pair.time && a.pair.date !== b.pair.date && by.some(of => followOneAnother(joined, cells, a.name, b.name, of)));
    if (span) [begin, main] = [span[0].pair, span[1].pair];
  }
  const taken = new Set(names);
  const named = (pair: {date: number; time: number}) => {
    const base = pair.date === pair.time ? names[pair.date] : `${names[pair.date]} ${names[pair.time]}`.trim() || "timestamp";
    let name = base;
    for (let suffix = 2; taken.has(name); suffix += 1) name = `${base} ${suffix}`;
    taken.add(name);
    return name;
  };
  const result: DateTimeColumns = {date: names[main.date], time: names[main.time], name: named(main)};
  if (begin) {
    const name = named(begin);
    result.start = {date: names[begin.date], time: names[begin.time], name: startNamed(name) ? name : startTitle(name, [...names, result.name])};
  }
  return result;
}

const field = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?:\s*([AaPp])\.?[Mm]\.?)?$/;
/** A time of day in seconds since midnight ("14:05" 50700, "2:05 PM" 50700), NaN for other text. */
export function clockSeconds(written: string): number {
  const text = plainClock(written);
  const compact = COMPACT_CLOCK.exec(text);
  if (compact) return Number(compact[1]) * 3600 + Number(compact[2]) * 60 + Number(compact[3]);
  const worded = WORDED_CLOCK.exec(text);
  if (worded) return Number(worded[1]) * 3600 + Number(worded[2] ?? worded[3] ?? 0) * 60;
  const short = SHORT_CLOCK.exec(text);
  if (short) return Number(short[1]) * 3600 + Number(short[2]) * 60;
  const match = CLOCK.exec(text);
  if (!match) return NaN;
  let hour = Number(match[1]);
  if (match[4]) hour = hour % 12 + (/p/i.test(match[4]) ? 12 : 0);
  return hour * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0);
}

/**
 * A day and a time of day as one time. Round LM-C58: SAP's "20250422" and "134338" join as "2025-04-22 13:43:38", which
 * the CSV reader reads as a time.
 */
export function joinedDayClock(date: string, written: string): string {
  const time = plainClock(written);
  const compactDay = COMPACT_DATE.exec(date), compactClock = COMPACT_CLOCK.exec(time), worded = WORDED_CLOCK.exec(time), short = SHORT_CLOCK.exec(time);
  const day = compactDay ? `${compactDay[1]}-${compactDay[2]}-${compactDay[3]}` : withoutWeekday(date);
  const clock = compactClock ? `${compactClock[1]}:${compactClock[2]}:${compactClock[3]}` : worded ? `${worded[1].padStart(2, "0")}:${worded[2] ?? worded[3] ?? "00"}` : short ? `${short[1].padStart(2, "0")}:${short[2]}` : time;
  return day ? clock ? `${day} ${clock}` : day : "";
}

/**
 * The day after a date as it is written ("31.12.2024" "01.01.2025", "2024-02-28" "2024-02-29"); null when unread.
 * A date of two numbers that could each be the month is read as the CSV reader reads its column: month-first unless
 * `dayFirst` (the column shows only the day-first order, see dayFirstDates).
 */
export function nextDayText(date: string, dayFirst = false): string | null {
  const iso = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(date);
  const other = iso ? null : /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(date);
  if (!iso && !other) return null;
  const monthFirst = !!other && !(Number(other[1]) > 12 || dayFirst && Number(other[3]) <= 12);
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[3]), Number(iso[4])]
    : monthFirst ? [Number(other![4]), Number(other![1]), Number(other![3])] : [Number(other![4]), Number(other![3]), Number(other![1])];
  const next = new Date(Date.UTC(year < 100 ? 2000 + year : year, month - 1, day + 1));
  if (!Number.isFinite(next.getTime())) return null;
  const width = (value: number, like: string) => String(value).padStart(like.length, "0");
  if (iso) return `${next.getUTCFullYear()}${iso[2]}${width(next.getUTCMonth() + 1, iso[3])}${iso[2]}${width(next.getUTCDate(), iso[4])}`;
  const shownYear = other![4].length === 2 ? String(next.getUTCFullYear() % 100).padStart(2, "0") : String(next.getUTCFullYear());
  const a = monthFirst ? width(next.getUTCMonth() + 1, other![1]) : width(next.getUTCDate(), other![1]);
  const b = monthFirst ? width(next.getUTCDate(), other![3]) : width(next.getUTCMonth() + 1, other![3]);
  return `${a}${other![2]}${b}${other![2]}${shownYear}`;
}

/**
 * Whether a column's dates show only the day-first order (a first number over 12, none second), as the CSV reader judges
 * it. Round LM-C107: dates written with dots have the day first where no number is over 12 either.
 */
export function dayFirstDates(cells: readonly string[]): boolean {
  let dayFirst = false;
  for (const cell of cells) {
    const match = /^\s*(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})\b/.exec(cell);
    if (!match) continue;
    const first = Number(match[1]), second = Number(match[3]);
    if (!first || !second) continue;
    if (second > 12 && second <= 31 && first <= 12) return false;
    if (first > 12 && first <= 31 && second <= 12 || match[2] === ".") dayFirst = true;
  }
  return dayFirst;
}

/**
 * The CSV text with the date and time-of-day columns joined into one, `columns.name`, holding each row's date and
 * time joined by a space (the date alone when the time is empty, empty without a date). Round LM-C37: the joined
 * column takes the date column's place and the time column goes: the two said nothing the timestamp does not, and
 * the opened log, its exports and its attribute lists carried all three. Round LM-C38: a start pair
 * (`columns.start`) is joined the same way, in its date column's place; where the two share one date
 * ("Datum;Von;Bis") the end goes in its time column's place, and an end before the start is on the next day. Every other
 * field is written as it was read.
 */
export function withDateTimeColumn(text: string, delimiter: string, columns: DateTimeColumns): string {
  const records = csvRecords(text, false, 1);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const at = (name: string) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`The file has no "${name}" column.`);
    return index;
  };
  const date = at(columns.date), time = at(columns.time);
  const start = columns.start ? {date: at(columns.start.date), time: at(columns.start.time)} : null;
  // Under one date ("Datum;Von;Bis") the start takes the date's place and the end its own time's.
  const shared = start?.date === date, mainAt = shared ? time : date, startAt = start ? start.date : -1;
  const dropped = (shared ? [start!.time] : [time, ...(start ? [start.time] : [])]).sort((a, b) => b - a);
  const joined = (values: string[], cell: string, startCell: string) => {
    if (startAt >= 0) values[startAt] = startCell;
    values[mainAt] = cell;
    for (const index of dropped) if (index < values.length) values.splice(index, 1);
    return values.map(value => field(value, delimiter)).join(delimiter);
  };
  // Only under one shared date are the rows gone through before, to learn how its dates are written.
  const dayFirst = shared && dayFirstDates(cellsOf(text, delimiter, date));
  const asked = [...new Set([date, time, ...(start ? [start.date, start.time] : [])])].sort((a, b) => a - b), place = (column: number) => asked.indexOf(column);
  const dateAt = place(date), timeAt = place(time), startDateAt = start ? place(start.date) : -1, startTimeAt = start ? place(start.time) : -1;
  const next: (string | typeof DROPPED)[] = asked.map(() => DROPPED), rows = new CellRows(text, delimiter, asked);
  while (rows.next()) {
    if (rows.index === 0) { rows.write(joined(header, columns.name, columns.start?.name ?? "")); continue; }
    let day = (rows.cell(dateAt) ?? "").trim();
    const clock = (rows.cell(timeAt) ?? "").trim();
    let startCell = "";
    if (start) {
      const startDay = (rows.cell(startDateAt) ?? "").trim(), startClock = (rows.cell(startTimeAt) ?? "").trim();
      startCell = joinedDayClock(startDay, startClock);
      if (shared && day && clock && startClock && clockSeconds(clock) < clockSeconds(startClock)) day = nextDayText(day, dayFirst) ?? day;
    }
    const cell = joinedDayClock(day, clock);
    // A row too short for all of them is filled up.
    if (rows.cell(asked.length - 1) === undefined) { rows.write(joined(csvHeaderNames(rows.record, delimiter), cell, startCell)); continue; }
    if (startAt >= 0) next[place(startAt)] = startCell;
    next[place(mainAt)] = cell;
    rows.replace(next);
  }
  return rows.written();
}

const dateTimeJob = tableJob("date and time", ({delimiter, columns}: {delimiter: string; columns: DateTimeColumns}) => (text) => withDateTimeColumn(text, delimiter, columns));

/** The cells of one column, "" where a row is too short. */
function cellsOf(text: string, delimiter: string, column: number): string[] {
  const rows = new CellRows(text, delimiter, [column]), cells: string[] = [];
  while (rows.next()) if (rows.index > 0) cells.push(rows.cell(0) ?? "");
  return cells;
}

/**
 * The file with the date and time-of-day columns joined (read as UTF-8, or as
 * Windows-1252 when it is not UTF-8), a few megabytes at a time: round LM-C6
 * found the whole-file join of a 108 MB export holding the text three times
 * over (the file, its records, the joined lines), and a file of a few hundred
 * megabytes past the browser's longest string.
 */
export async function fileWithDateTimeColumn(file: File, delimiter: string, columns: DateTimeColumns): Promise<File> {
  return fileRewrittenBy(file, dateTimeJob, {delimiter, columns});
}

/**
 * Round LM-C5: whether a sampled timestamp column writes its times with a
 * zone name ("2024-01-15 10:00:00 CET", "Mon Jan 15 10:00:00 CET 2024",
 * "... Europe/Berlin") rather than an offset: at least 80% of its filled
 * values. The CSV reader (like pandas) keeps such times as text, so the log
 * would open without a single duration.
 */
export function zoneNamedColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => zonedTimeText(value) !== null).length >= values.length * 0.8;
}

/**
 * The CSV text with each cell of the column that `convert` reads written as
 * it returns it (a zone-named or Unix time as an ISO time with its offset,
 * the same instant); rows whose cell it does not read are written back as
 * they were read.
 */
export function withReadableTimes(text: string, delimiter: string, column: string, convert: (value: string) => string | null): string {
  const header = csvRecords(text, false, 1)[0];
  if (header === undefined) return text;
  const index = csvHeaderNames(header, delimiter).indexOf(column);
  if (index < 0) throw new Error(`The file has no "${column}" column.`);
  const records = new CellRows(text, delimiter, [index]);
  while (records.next()) {
    const cell = records.index === 0 ? undefined : records.cell(0), written = cell === undefined ? null : convert(cell);
    if (written === null) records.keep(); else records.replace([written]);
  }
  return records.written();
}

/** withReadableTimes for zone-named times ("2024-01-15 10:00:00 CET" becomes "2024-01-15T10:00:00+01:00"). */
export const withZonedTimes = (text: string, delimiter: string, column: string): string =>
  withReadableTimes(text, delimiter, column, zonedTimeText);

// Round LM-C5: Unix times. Database, telemetry and API exports often write a
// time as seconds (or milliseconds, ...) since 1970: the CSV reader, like
// pandas, keeps such a column as numbers, so the log opened without a single
// time. A column whose values are whole numbers of one unit between 1990 and
// 2100 reads as such times.
const UNIX_UNITS: ReadonlyArray<{name: string; ms: number}> = [
  {name: "seconds", ms: 1000}, {name: "milliseconds", ms: 1}, {name: "microseconds", ms: 1e-3}, {name: "nanoseconds", ms: 1e-6},
];
const UNIX_FROM = Date.UTC(1990, 0, 1), UNIX_TO = Date.UTC(2100, 0, 1);
const UNIX_NUMBER = /^\d{9,19}(\.\d+)?$/;

/** The unit of a sampled column of Unix times (at least 80% of its filled values, all of one unit), else null. */
export function unixTimeUnit(rows: readonly string[][], index: number): {name: string; ms: number} | null {
  if (index < 0) return null;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  if (!values.length) return null;
  for (const unit of UNIX_UNITS) {
    const fits = values.filter(value => {
      if (!UNIX_NUMBER.test(value) || (unit.ms < 1000 && value.includes("."))) return false;
      const time = Number(value) * unit.ms;
      return time >= UNIX_FROM && time < UNIX_TO;
    }).length;
    if (fits >= values.length * 0.8) return unit;
  }
  return null;
}

/** A Unix time of the unit as an ISO UTC time ("1293715920" seconds: "2010-12-30T13:32:00Z"); null for other text. */
export function unixTimeText(value: string, unit: {ms: number}): string | null {
  const text = value.trim();
  if (!UNIX_NUMBER.test(text)) return null;
  // Whole milliseconds; nanoseconds beyond 2^53 lose only their last digits.
  const time = Math.round(Number(text) * unit.ms);
  if (!(time >= UNIX_FROM && time < UNIX_TO)) return null;
  const iso = new Date(time).toISOString();
  return time % 1000 === 0 ? `${iso.slice(0, 19)}Z` : iso;
}

/** Round LM-C70: a Unix time of any unit as an ISO UTC time (the units' numbers lie far apart); null for other text, compact digits ("202404180816") too. */
export function anyUnixTimeText(value: string): string | null {
  if (!UNIX_NUMBER.test(value.trim()) || writtenTimeText(value) !== null) return null;
  for (const unit of UNIX_UNITS) { const text = unixTimeText(value, unit); if (text !== null) return text; }
  return null;
}

// Round LM-C11: Excel date serials. A sheet whose time cells have the General
// (or a number) format, saved as CSV or opened as .xlsx, writes each time as
// days since 1899-12-30 ("45400.344444" is 2024-04-18 08:16); the CSV reader
// keeps them as numbers, so the log opened with no time read at all and no
// word why. A column of such numbers between 1990 and 2100 reads as the wall
// times they are (Excel keeps no zone), to the nearest second.
const EXCEL_SERIAL = /^\d{5}(\.\d+)?$/;
const EXCEL_FROM = 32874, EXCEL_TO = 73051; // 1990-01-01, 2100-01-01

/** Whether a sampled column holds Excel date serials (at least 80% of its filled values). */
export function excelSerialColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => excelSerialText(value) !== null).length >= values.length * 0.8;
}

/** An Excel date serial as the wall time it shows ("45400.344444": "2024-04-18T08:16:00"); null for other text. */
export function excelSerialText(value: string): string | null {
  const text = value.trim();
  if (!EXCEL_SERIAL.test(text)) return null;
  const serial = Number(text);
  if (!(serial >= EXCEL_FROM && serial < EXCEL_TO)) return null;
  const iso = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86400) * 1000).toISOString();
  return iso.slice(0, 19);
}

// Round LM-C11: two more ways systems write times that the CSV reader keeps
// as text or numbers. Oracle's default timestamp ("18-APR-24 08.16.00.000000
// AM", SQL Developer and many database exports) and compact digits
// ("20240418081600", "202404180816", "20240418", SAP and mainframe exports).
// Both open with no time read, each case's events ordered by that text.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ORACLE_TIME = /^(\d{1,2})-([a-z]{3})-(\d{2}|\d{4})(?:\s+(\d{1,2})[.:](\d{2})(?:[.:](\d{2})(?:[.,](\d{1,9}))?)?(?:\s*([ap]\.?m\.?))?)?$/i;
// Round LM-C68: with thousandths and GMT too ("20250203T081200.123 GMT", Pega's times).
// Round LM-C141: and with colons between hours and minutes ("20250203 08:12:00", laboratory systems).
// Round OT: and with a hyphen before them ("20250203-08:12:00.123", the messages of exchanges and brokers).
const COMPACT_TIME = /^(\d{4})(\d{2})(\d{2})(?:(?:[T ]?|-(?=\d{2}:))(\d{2}):?(\d{2})(?::?(\d{2})(?:\.(\d{1,9}))?)?(?:\s*(GMT|UTC|Z|[+-]\d{2}:?\d{2}))?)?$/;
// Round LM-C109: eBay's reports ("Sep-02-25").
const MONTH_FIRST = /^([a-z]{3})-(\d{1,2})-(\d{2}|\d{4})$/i;
// Round LM-C139: airlines' and forwarders' "03MAR25" and "03MAR25 0812Z".
const RUN_TOGETHER = /^(\d{1,2})([a-z]{3})(\d{2}|\d{4})(?:[ /]?(\d{2}):?(\d{2})(Z)?)?$/i;

// Round LM-C378: a day by its week, as planners and factories write it ("2026-W05-3", "2026W053"): Wednesday of the fifth week.
const WEEK_DAY = /^(\d{4})-?W(0[1-9]|[1-4]\d|5[0-3])-?([1-7])$/i;
/** The day of an ISO week date, null where the year has no such week. */
function weekDay(year: number, week: number, weekday: number): string | null {
  const fourth = Date.UTC(year, 0, 4), monday = fourth - (new Date(fourth).getUTCDay() + 6) % 7 * 86_400_000, day = new Date(monday + ((week - 1) * 7 + weekday - 1) * 86_400_000);
  const thursday = new Date(day.getTime() + (4 - weekday) * 86_400_000);
  return thursday.getUTCFullYear() === year && year >= 1990 ? `${day.toISOString().slice(0, 10)}T00:00:00` : null;
}

/** An Oracle-style or compact-digit time as an ISO wall time ("18-APR-24 08.16.00.000000 PM": "2024-04-18T20:16:00"); null for other text. */
export function writtenTimeText(value: string): string | null {
  const text = value.trim(), inWeek = WEEK_DAY.exec(text);
  if (inWeek) return weekDay(Number(inWeek[1]), Number(inWeek[2]), Number(inWeek[3]));
  const oracle = ORACLE_TIME.exec(text);
  if (oracle) {
    const month = MONTHS.indexOf(oracle[2].toLowerCase()) + 1;
    if (!month) return null;
    // Two-digit years as Oracle's RR: 00-49 in this century, 50-99 in the last.
    const year = oracle[3].length === 4 ? Number(oracle[3]) : Number(oracle[3]) + (Number(oracle[3]) < 50 ? 2000 : 1900);
    let hour = Number(oracle[4] ?? 0);
    const half = oracle[8]?.toLowerCase().replace(/\./g, "");
    if (half) { if (hour < 1 || hour > 12) return null; hour = hour % 12 + (half === "pm" ? 12 : 0); }
    return wallTime(year, month, Number(oracle[1]), hour, Number(oracle[5] ?? 0), Number(oracle[6] ?? 0), oracle[7] ?? "");
  }
  const compact = COMPACT_TIME.exec(text);
  if (compact) {
    const [, year, month, day, hour, minute, second, fraction, zone] = compact;
    const time = wallTime(Number(year), Number(month), Number(day), Number(hour ?? 0), Number(minute ?? 0), Number(second ?? 0), fraction ?? "");
    const offset = /^([+-]\d{2}):?(\d{2})$/.exec(zone ?? "");
    return time && Number(year) >= 1990 ? `${time}${offset ? `${offset[1]}:${offset[2]}` : zone ? "Z" : ""}` : null;
  }
  const run = RUN_TOGETHER.exec(text), of = run ? MONTHS.indexOf(run[2].toLowerCase()) + 1 : 0;
  if (run && of) {
    const time = wallTime(run[3].length === 4 ? Number(run[3]) : Number(run[3]) + (Number(run[3]) < 50 ? 2000 : 1900), of, Number(run[1]), Number(run[4] ?? 0), Number(run[5] ?? 0));
    return time && time + (run[6] ? "Z" : "");
  }
  const named = MONTH_FIRST.exec(text), month = named ? MONTHS.indexOf(named[1].toLowerCase()) + 1 : 0;
  if (named && month) return wallTime(named[3].length === 4 ? Number(named[3]) : Number(named[3]) + (Number(named[3]) < 50 ? 2000 : 1900), month, Number(named[2]));
  return null;
}

/** Whether a sampled column writes its times in Oracle's or compact digits (at least 80% of its filled values). */
export function writtenTimeColumn(rows: readonly string[][], index: number): boolean {
  if (index < 0) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
  return values.length > 0 && values.filter(value => writtenTimeText(value) !== null).length >= values.length * 0.8;
}

/**
 * Round LM-C5: how a sampled timestamp column must be rewritten before the
 * CSV reader can read it (zone names, Unix times or, round LM-C11, Excel date
 * serials, Oracle-style or compact-digit times, round LM-C68: loosely written ones), else null.
 */
export function timeColumnRewrite(rows: readonly string[][], index: number): TimeReading & {convert: (value: string) => string | null} | null {
  const read = (reading: TimeReading) => { const convert = timeConverter(reading); return convert && {...reading, convert}; };
  if (zoneNamedColumn(rows, index)) return read({kind: "zone names"});
  // Before Unix times: "202404180816" also reads as milliseconds (in 2034).
  if (writtenTimeColumn(rows, index)) return read({kind: "written"});
  const unit = unixTimeUnit(rows, index);
  if (unit) return read({kind: "unix", unit: unit.name, ms: unit.ms});
  if (excelSerialColumn(rows, index)) return read({kind: "excel"});
  // Round LM-C68: as people and browsers write them ("03/02/2025, 08:05", "03.02.2025 08:05 Uhr").
  return index < 0 ? null : read({kind: "loose", sample: rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "")});
}

/** How a column's times are written. Round NF: as data, for the helpers that rewrite a large table; `sample` tells the order of loosely written dates. */
export type TimeReading = {kind: "zone names" | "excel" | "written"; unit?: undefined} | {kind: "unix"; unit: string; ms: number} | {kind: "loose"; sample: readonly string[]; unit?: undefined};
function timeConverter(reading: TimeReading): ((value: string) => string | null) | null {
  switch (reading.kind) {
    case "zone names": return zonedTimeText;
    case "written": return writtenTimeText;
    case "excel": return excelSerialText;
    case "unix": return (value) => unixTimeText(value, reading);
    case "loose": return looseTimeConverter(reading.sample);
  }
}

/**
 * Where the text's last complete record ends (after its line break), reading
 * quotes as csvRecords does (a quote opens a field only at a record start or
 * after a delimiter); 0 when no record is complete.
 */
export const completeRecordsEnd = (text: string): number => lastRecordEnd(text);

/**
 * The file with the column's times rewritten by `convert` (read as UTF-8, or
 * as Windows-1252 when it is not UTF-8), a few megabytes at a time, so a log
 * of millions of rows is never one string.
 */
export async function fileWithReadableTimes(file: File, delimiter: string, column: string, convert: (value: string) => string | null): Promise<File> {
  return fileRewrittenInPieces(file, (text) => withReadableTimes(text, delimiter, column, convert));
}

const readableTimesJob = tableJob("readable times", ({delimiter, column, reading}: {delimiter: string; column: string; reading: TimeReading}) => {
  const convert = timeConverter(reading)!;
  return (text) => withReadableTimes(text, delimiter, column, convert);
});
/** Round NF: the same for times as `timeColumnRewrite` found them, with help for a large file. */
export const fileWithTimesRead = (file: File, delimiter: string, column: string, {convert: _convert, ...reading}: TimeReading & {convert: unknown}): Promise<File> =>
  fileRewrittenBy(file, readableTimesJob, {delimiter, column, reading: reading as TimeReading});

/**
 * The file (read as UTF-8, or as Windows-1252 when it is not UTF-8) written
 * through `rewrite` a few megabytes at a time: each piece of whole records goes
 * through it behind the header line, and the header it writes is kept once.
 * The new file is named `name` (the file's own name by default).
 */
export async function fileRewrittenInPieces(file: File, rewrite: (text: string) => string, name = file.name): Promise<File> {
  // Round MZ: each piece is handed over as it is written. All of 150 MB at the end stopped the page for a second.
  const parts: Blob[] = [], texts: string[] = [];
  await forEachPieceOf(file, (body) => {
    const written = rewrite(body), own = parts.length ? written.slice(written.indexOf("\n") + 1) : written;
    parts.push(new Blob([own]));
    texts.push(own);
  });
  // Round ND: what is written from text is UTF-8, no need to look through all of it again.
  const result = markUtf8(new File(parts, name, {type: file.type || "text/csv", lastModified: file.lastModified}));
  keepText(result, texts);
  return result;
}

/**
 * Round LM-C58: each piece of a few megabytes of whole records of the file (read as UTF-8, or as Windows-1252 when
 * it is not UTF-8), the header line ahead of each, in order: for a pass that reads the whole file before it is
 * rewritten. Round LM-C107: `visit` ends the pass by answering false. Round NF: it may take its time (table-work.ts).
 */
export async function forEachPieceOf(file: File, visit: (text: string) => unknown): Promise<void> {
  // Round NE: what is left of a piece is kept behind the header line, so a piece is put together once, not twice.
  let carry = "", header: string | null = null, above = 0;
  for await (const text of textPieces(await utf8TableFile(file))) {
    carry += text;
    if (carry.length < 1 << 21) continue;
    const end = completeRecordsEnd(carry);
    if (end <= above) continue;
    // The header goes through once; later pieces are rows under it.
    const body = carry.slice(0, end);
    if (header === null) { header = `${csvRecords(body, false, 1)[0] ?? ""}\n`; above = header.length; }
    if (await visit(body) === false) return;
    carry = header + carry.slice(end);
    // A file in memory is read without a pause of its own: the page paints and answers between the pieces.
    await nextTurn();
  }
  if (carry.length > above) await visit(carry);
}

/** The file with its zone-named times written with offsets. */
export const fileWithZonedTimes = (file: File, delimiter: string, column: string): Promise<File> =>
  fileWithReadableTimes(file, delimiter, column, zonedTimeText);
