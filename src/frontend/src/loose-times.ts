// Round LM-C68: times as people and browsers write them. A web app's export written with JavaScript's
// toLocaleString ("03/02/2025, 08:05", "2/3/2025, 8:05:00 AM" with a narrow no-break space before the AM), Moodle's
// "3/02/25, 08:05", a German report's "03.02.2025 08:05 Uhr" or "Mo, 03.02.2025 um 08:05", a French "03/02/2025 08h05":
// the CSV reader keeps all of these as text, so the log opened without a single duration, or read a few of them with
// day and month exchanged. A column of such times is written as plain ones before the log opens.
import { offsetText } from "./log-clock";
import { abbreviationOffset, zonedTimeText } from "./zoned-times";

/** The fields as an ISO wall time, null when they are no time. */
export function wallTime(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, fraction = ""): string | null {
  if (year < 1900 || year >= 2100 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCDate() !== day) return null;
  const two = (value: number) => String(value).padStart(2, "0");
  const digits = fraction.replace(/0+$/, "").slice(0, 6);
  return `${year}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}${digits ? `.${digits}` : ""}`;
}

// The month names in English, German, French, Spanish, Italian, Dutch, Portuguese, Polish and the Nordic languages,
// accents left out; a name shortened to three letters or more reads as the one month it begins ("jui" begins two).
const MONTH_NAMES: ReadonlyArray<string> = [
  "january januar jaenner janner janvier enero gennaio januari janeiro stycznia styczen", "february februar fevrier febrero febbraio februari fevereiro lutego luty",
  "march marz maerz mars marzo maart marco marca marzec mrz mrt", "april avril abril aprile kwietnia kwiecien",
  "may mai mayo maggio mei maio maja maj", "june juni juin junio giugno junho czerwca czerwiec", "july juli juillet julio luglio julho lipca lipiec",
  "august aout agosto augustus augusti sierpnia sierpien", "september septembre septiembre settembre setembro wrzesnia wrzesien",
  "october oktober octobre octubre ottobre outubro pazdziernika pazdziernik", "november novembre noviembre novembro listopada listopad",
  "december dezember decembre diciembre dicembre dezembro desember grudnia grudzien",
];
const MONTH_WORDS = MONTH_NAMES.map((names) => names.split(" "));
const ENGLISH_MONTH = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/;
// Sunday first, as Date counts them; two letters as German and Dutch shorten them.
const WEEKDAY_STARTS: ReadonlyArray<readonly string[]> = [
  ["sun", "son", "so", "dim", "dom", "zon", "zo"], ["mon", "mo", "lun", "maa", "ma", "seg"], ["tue", "die", "di", "mar", "din", "ter"],
  ["wed", "mit", "mi", "mer", "mie", "woe", "wo", "qua"], ["thu", "don", "do", "jeu", "jue", "gio", "qui"],
  ["fri", "fre", "fr", "ven", "vie", "vri", "vr", "sex"], ["sat", "sam", "sa", "sab", "zat", "za"],
];
const WEEKDAY_OF = new Map(WEEKDAY_STARTS.flatMap((starts, index) => starts.map((start) => [start, index] as const)));

const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const months = new Map<string, number>();
/** The month a name or its first letters stand for; 0 for another word. */
export function monthOf(name: string): number {
  const word = fold(name);
  let month = months.get(word);
  if (month === undefined) {
    const found = word.length < 3 ? [] : MONTH_WORDS.flatMap((names, index) => names.some((full) => full.startsWith(word)) ? [index + 1] : []);
    month = found.length === 1 ? found[0] : 0;
    if (months.size < 1000) months.set(word, month);
  }
  return month;
}
const weekdayOf = (name: string) => { const word = fold(name); return WEEKDAY_OF.get(word.length === 2 ? word : word.slice(0, 3)); };

const LETTERS = "[A-Za-z\\u00c0-\\u024f]";
const CLOCK = "(\\d{1,2})(?:([:.hH])(\\d{2})(?:[:.](\\d{2})(?:[.,](\\d{1,9}))?)?)(?: ?([AaPp])\\.? ?[Mm]\\b\\.?)?(?: ?(?:[Uu]hr|[Uu]ur|[Hh]rs?|h))?(?: ?(Z|UTC|GMT)(?![A-Za-z]))?(?: ?([+-]\\d{2})(?::?(\\d{2}))?)?";
const DATE = `(?:(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})|(\\d{1,2})([-/.])(\\d{1,2})\\6(\\d{4}|\\d{2})|(\\d{1,2})(?:\\.|st|nd|rd|th|er|º)?[ /-]?(?:de |of )?(${LETTERS}{3,12})\\.?,?[ /-]?(?:de |del )?(\\d{4}|\\d{2})|(${LETTERS}{3,12})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4}))`;
// Round LM-C84: a colon too ("30-12-2010:11.02", the running example of the textbooks; "10/Oct/2025:13:55:36 +0200", web servers).
const BETWEEN = "(,? ?(?:um|at|à|om|kl\\.?|klo|a las|alle|às|den|@|T|-|–|:|\\|)? ?)";
const DATE_FIRST = new RegExp(`^${DATE}(?:${BETWEEN}${CLOCK})?$`);
const CLOCK_FIRST = new RegExp(`^${CLOCK}${BETWEEN}${DATE.replace("\\2", "\\12").replace("\\6", "\\16")}$`);
const WEEKDAY = new RegExp(`^(${LETTERS}{2,12})\\.?,? (?=.*\\d)`);
// C's and Unix' "Mon Feb  3 08:05:00 2025".
// Round LM-C308: with the zone before the year, as Twitter wrote its messages' ("Oct 31 22:10:47 +0000 2017"), or behind it, as git does.
const YEAR_LAST = new RegExp(`^(${LETTERS}{3}) (\\d{1,2}) (\\d{2}:\\d{2}(?::\\d{2})?)(?: ([+-]\\d{2}:?\\d{2}))? (\\d{4})(?: ([+-]\\d{2}:?\\d{2}))?$`);

interface LooseTime {
  /** The ISO time; of a numeric date the reading day-first, null when it is none. */
  iso: string | null;
  /** The ISO time of a numeric date read month-first. */
  monthFirst?: string | null;
  /** A numeric date as it was written, with a plain clock: "3/2/2025 08:05:00". */
  asWritten?: string;
  /** Whether dots stand between the numbers, which only day-first dates have. */
  dots?: boolean;
  weekday?: number;
  /** Whether the CSV reader reads the text as it is. */
  plain: boolean;
}

function parsed(text: string, weekday: number | undefined): LooseTime | null {
  let match = DATE_FIRST.exec(text), date: (string | undefined)[], clock: (string | undefined)[], between = "";
  const first = match !== null;
  if (match) { date = match.slice(1, 15); between = match[15] ?? ""; clock = match.slice(16, 25); }
  else if ((match = clockFirst(text))) { clock = match.slice(1, 10); between = match[10] ?? ""; date = match.slice(11, 25); }
  else return null;
  // "2025-02-0308:05" and "3.2.2025" with the clock run on are no times.
  if (clock[0] !== undefined && between === "") return null;
  let hour = Number(clock[0] ?? 0);
  if (clock[5]) { if (hour < 1 || hour > 12) return null; hour = hour % 12 + (/p/i.test(clock[5]) ? 12 : 0); }
  const minute = Number(clock[2] ?? 0), second = Number(clock[3] ?? 0), fraction = clock[4] ?? "";
  // Round LM-C75: PostgreSQL writes whole hours alone ("2025-01-01 08:00:00+01"), always with the seconds; "10:00-12" is
  // a time of day and another.
  const hourZone = clock[7] !== undefined && clock[8] === undefined;
  if (hourZone && (clock[3] === undefined || Math.abs(Number(clock[7])) > 14)) return null;
  const zone = clock[7] ? `${clock[7]}:${clock[8] ?? "00"}` : clock[6] ? "Z" : "";
  const time = (year: number, month: number, day: number) => { const wall = wallTime(year, month, day, hour, minute, second, fraction); return wall && wall + zone; };
  const full = (year: string) => year.length === 2 ? Number(year) + (Number(year) < 70 ? 2000 : 1900) : Number(year);
  const plainClock = clock[0] === undefined || first && !hourZone && (between === " " || between === "T") && clock[1] === ":" && !/(?:uhr|uur|h|hrs?)(?: |$)/i.test(text.slice(10));
  if (date[0]) return { iso: time(Number(date[0]), Number(date[2]), Number(date[3])), weekday, plain: plainClock && weekday === undefined };
  if (date[4]) {
    const [a, b, year] = [Number(date[4]), Number(date[6]), full(date[7]!)];
    const two = (value: number) => String(value).padStart(2, "0");
    const shown = clock[0] === undefined ? "" : ` ${two(hour)}:${two(minute)}:${two(second)}${fraction ? `.${fraction.slice(0, 6)}` : ""}${zone}`;
    return { iso: time(year, b, a), monthFirst: time(year, a, b), asWritten: `${date[4]}${date[5]}${date[6]}${date[5]}${year}${shown}`,
      dots: date[5] === ".", weekday, plain: plainClock && weekday === undefined };
  }
  const [day, name, year] = date[8] ? [date[8], date[9]!, date[10]!] : [date[12]!, date[11]!, date[13]!];
  const month = monthOf(name);
  return month ? { iso: time(full(year), month, Number(day)), weekday, plain: plainClock && ENGLISH_MONTH.test(name.toLowerCase()) && !/\bde\b|\bof\b|\d[ .-]*\p{L}+\.?,/u.test(text) } : null;
}
const WEEK = /^(?:(\d{4})[ \-/.]?(?:W|KW|CW|WK|week|woche|semaine|semana)[ .-]?(\d{1,2})(?:-?([1-7]))?|(?:W|KW|CW|WK|week|woche|semaine|semana)[ .-]?(\d{1,2})(?:[ ,]{1,2}|[ ]?[/\-.][ ]?)(\d{4}))$/i;
/** The Monday (or the day named) of a week of a year by ISO's count, as a day; null for any other text. */
export function weekStart(text: string): string | null {
  const match = WEEK.exec(text);
  if (!match) return null;
  const year = Number(match[1] ?? match[5]), week = Number(match[2] ?? match[4]), day = Number(match[3] ?? 1);
  // The fourth of January is always in the first week.
  const fourth = new Date(Date.UTC(year, 0, 4)), first = fourth.getTime() - ((fourth.getUTCDay() + 6) % 7) * 86_400_000, at = first + ((week - 1) * 7 + day - 1) * 86_400_000;
  const thursday = new Date(first + ((week - 1) * 7 + 3) * 86_400_000);
  return week < 1 || year < 1900 || year >= 2100 || thursday.getUTCFullYear() !== year ? null : new Date(at).toISOString().slice(0, 10);
}
const clockFirst = (text: string) => /^\d{1,2}[:.hH]\d{2}/.test(text) ? CLOCK_FIRST.exec(text) : null;

function looseTime(value: string): LooseTime | null {
  if (value.length < 6 || value.length > 90 || !/\d/.test(value)) return null;
  const odd = /[\u00a0\u2009\u202f\u200e\u200f]/.test(value);
  let text = value.replace(/[\u200e\u200f]/g, "").replace(/\s+/g, " ").trim();
  // Round LM-C141: thousandths after a colon ("03 Mar 2025 08:49:55:000", the audit trails of clinical trials).
  text = text.replace(/(\d{2}:\d{2}:\d{2}):(\d{3})(?!\d)/, "$1.$2");
  // JavaScript's "Mon Feb 03 2025 08:05:00 GMT+0100 (Central European Standard Time)".
  text = text.replace(/ \([^()]*\)$/, "").replace(/ (?:GMT|UTC)(?=[+-]\d)/, " ");
  // Round LM-C108: Go's "2025-09-01 08:00:00.5 +0000 UTC" (its clock's "m=+0.012" behind it), as its services and Uber's data export write times.
  text = text.replace(/( ?[+-]\d{2}:?\d{2}) (?:[A-Z]{3,5}|[+-]\d{2,4})(?: m=[+-][\d.]+)?$/, "$1");
  // Round LM-C238: the short name of a zone behind any of these ("Jan 6, 2025 5:33:00 PM PST" of Amazon's payments, "06.01.2025 17:33 Uhr MEZ").
  text = text.replace(/(:\d{2}(?:[.,]\d+)?(?: ?[AaPp]\.? ?[Mm]\.?)?(?: ?[Uu]hr)?) \(?([A-Z]{3,5})\)?$/, (whole, clock: string, name: string) => { const offset = /^(?:UTC|GMT)$/.test(name) ? undefined : abbreviationOffset(name); return offset === undefined ? whole : `${clock} ${offsetText(offset)}`; });
  // Round LM-C99: "2025.09.01. 10:48" and "2025. 9. 1. 오전 10:48" (Hungary, Korea), a dot after the day too; and the
  // halves of the day where they are written before the hour. "1. 9. 2025 10:48", as Czechs and Croats space it.
  text = text.replace(/^(\d{4})\. ?(\d{1,2})\. ?(\d{1,2})\.(?= |$)/, "$1-$2-$3").replace(/^(\d{4})\. (\d{1,2})\. (\d{1,2})$/, "$1-$2-$3").replace(/^(\d{1,2})\. (\d{1,2})\. ?(\d{4})\.?(?=[ ,]|$)/, "$1.$2.$3").replace(/^(\d{1,2}\.\d{1,2}\.\d{4})\.(?= |$)/, "$1").replace(/^令和 ?(\d{1,2}|元) ?年/, (_, year: string) => `${2018 + (year === "元" ? 1 : Number(year))}年`).replace(/^(\d{4}) ?[年년] ?(\d{1,2}) ?[月월] ?(\d{1,2}) ?[日일](?:\s?[(（][月火水木金土日一二三四五六월화수목금토일][)）])?(?= |$|\d|[上下午오])/, "$1-$2-$3 ").replace(/^([^时時시]* ?)(\d{1,2}) ?[时時시] ?(?:(\d{1,2}) ?[分분] ?(?:(\d{1,2}) ?[秒초])?)?$/, (_, day: string, hour: string, minute = "00", second = "") => `${day}${hour}:${minute.padStart(2, "0")}${second ? `:${second.padStart(2, "0")}` : ""}`).trim()
    .replace(/ (오전|오후|上午|下午|午前|午後) ?(\d{1,2}:\d{2}(?::\d{2})?)$/, (_, half: string, clock: string) => ` ${clock} ${/오전|上午|午前/.test(half) ? "AM" : "PM"}`).replace(/  +/g, " ");
  // Round LM-C82: a week ("2025-W07", "KW 7/2025", "CW07 2025") is its Monday.
  const week = weekStart(text);
  if (week) return { iso: week, plain: false };
  const read = (of: string, weekday?: number): LooseTime | null => {
    const last = YEAR_LAST.exec(of);
    if (!last) return parsed(of, weekday);
    const zone = last[4] ?? last[6], time = parsed(`${last[1]} ${last[2]} ${last[5]} ${last[3]}${zone ? ` ${zone}` : ""}`, weekday);
    return time && { ...time, plain: false };
  };
  let result = read(text);
  if (!result) {
    const named = WEEKDAY.exec(text), weekday = named ? weekdayOf(named[1]) : undefined;
    if (!named || weekday === undefined) return null;
    result = read(text.slice(named[0].length), weekday);
  }
  if (!result || result.iso === null && !result.monthFirst) return null;
  return { ...result, plain: result.plain && !odd && text === value.trim() };
}

const dayOfWeek = (iso: string | null | undefined) => iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay() : -1;

/** Whether the text is a time written loosely, one the CSV reader does not read (or a plain one with a month by name). */
export function looksLikeLooseTime(value: string): boolean {
  // Round LM-C234: "Fri 3/7/25", as Microsoft Project writes a day: its weekday says that it is one.
  return /\d[.:hH]\d\d|\d{4}|^令和|^\p{L}{2,12}\.?,? \d{1,2}([-/.])\d{1,2}\1\d{2}$/u.test(value) && looseTime(value) !== null;
}

/** The time as ISO text, or null: a numeric date is read day-first or month-first as the column says. */
export function looseTimeText(value: string, dayFirst: boolean): string | null {
  const read = looseTime(value);
  if (!read) return null;
  return read.asWritten === undefined || dayFirst || read.dots ? read.iso : read.monthFirst ?? null;
}

/**
 * How a sampled column of loosely written times is written plainly: null when under 80% of its filled values read, or
 * when the CSV reader reads every one as it is. Numeric dates become ISO ones where the sample shows which of the
 * numbers is the day (one over 12, the name of the weekday, or dots); else they keep their order, for the reader to
 * learn it from the whole column.
 */
export function looseTimeConverter(values: readonly string[]): ((value: string) => string | null) | null {
  const read = values.map(looseTime);
  const times = read.filter((time): time is LooseTime => time !== null);
  if (!times.length || times.length < values.length * 0.8 || times.every((time) => time.plain)) return null;
  let day = 0, month = 0;
  for (const time of times) {
    if (time.asWritten === undefined) continue;
    const asDay = time.iso !== null && (time.weekday === undefined || dayOfWeek(time.iso) === time.weekday);
    const asMonth = !!time.monthFirst && (time.weekday === undefined || dayOfWeek(time.monthFirst) === time.weekday);
    if (asDay && !asMonth) day += 1;
    else if (asMonth && !asDay) month += 1;
    else if (time.dots) day += 0.01;
  }
  const order = day > month ? "day" : month > day ? "month" : null;
  return (value) => {
    const time = looseTime(value);
    if (!time) return zonedTimeText(value);
    if (time.asWritten === undefined) return time.iso;
    // The other order for a date that is none in this one, as pandas reads it.
    return order === null ? time.asWritten : order === "day" ? time.iso ?? time.monthFirst ?? null : time.monthFirst ?? time.iso;
  };
}
