// Round LM-C131: dates and times as each country writes them.
//
// A web page, a spreadsheet or an app set to Russian writes "3 мар. 2025 г., 08:12", to Greek "3/3/2025, 8:12 μ.μ.", to
// Turkish "3 Mar 2025 Pazartesi", to Croatian "3. ožu 2025. 08:12", in Iran "1403/12/13". The names of the months were known in
// a dozen western languages only, so such a table opened without times. The browser itself knows how each language writes a
// date, so its months, weekdays, halves of the day and small words are asked for there. A column is read by the one language
// that all its values are written in; a word that language does not use in a date makes a text no date.
import { plainDigits } from "./csv-digits";

// The more spoken ones first: where two languages write the same, it is the same date.
const LANGUAGES = ["en-GB", "de", "fr", "es", "pt", "it", "nl", "pl", "ru", "uk", "tr", "cs", "sk", "hu", "ro", "bg", "el", "sv", "da", "nb", "fi", "hr", "sr", "sr-Latn", "sl", "bs", "mk", "sq", "et", "lv", "lt", "is",
  "he", "ar", "ar-EG", "fa", "ur", "hi", "bn", "ta", "th", "vi", "id", "ms", "ja", "zh-CN", "zh-TW", "zh-HK", "ko", "ca", "eu", "gl", "ga", "cy", "lb", "af", "sw", "fr-CA", "kk", "az", "ka", "hy"] as const;

type Field = "day" | "month" | "year";
interface Language { tag: string; months: Map<string, number>; full: readonly (readonly [string, number])[]; words: Set<string>; /** "μ.μ." with the hour shown beside it, and the hour of the day. */ halves: Map<string, number>; order: Field[]; dotted: boolean }

const WORD = /[\p{L}\p{M}]+/gu;
const plain = (text: string) => plainDigits(text.normalize("NFC")).replace(/[\u200e\u200f\u061c]/g, "").replace(/['’ʼ`´]/g, "").replace(/(?<=\p{L}\p{M}*)\.(?=\p{L})/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
const wordsOf = (text: string): string[] => plain(text).match(WORD) ?? [];
const longest = (words: readonly string[]) => words.reduce((best, word) => word.length > best.length ? word : best, "");
/** The letters of "μ.μ." or "PTG", as they stand beside a clock. */
const halfOf = (text: string) => wordsOf(text).join("");

const known = new Map<string, Language | null>();
function language(tag: string): Language | null {
  let found = known.get(tag);
  if (found !== undefined) return found;
  found = null;
  try {
    const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" });
    const months = new Map<string, number>(), full = new Map<string, number>(), words = new Set<string>(), halves = new Map<string, number>();
    const whole = [format({ dateStyle: "full", timeStyle: "medium" }), format({ dateStyle: "long", timeStyle: "short" }), format({ dateStyle: "medium", timeStyle: "medium" }), format({ dateStyle: "short", timeStyle: "short" }), format({ year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })];
    const names = [format({ month: "long" }), format({ month: "short" }), format({ day: "numeric", month: "long" }), format({ weekday: "short", day: "numeric", month: "short", year: "numeric" })];
    // Round QZ: made once and not for each of the twelve months and nine ways: that alone was half of what a language takes.
    const numbered = new Intl.DateTimeFormat("en-u-nu-latn", { month: "numeric", timeZone: "UTC", ...(tag === "fa" ? { calendar: "persian" } : {}) }), halved = format({ hour: "numeric", minute: "2-digit", hour12: true });
    for (let at = 0; at < 12; at++) {
      const date = new Date(Date.UTC(2025, at, 15, 9)), month = Number(numbered.format(date));
      for (const each of [...whole, ...names]) {
        const parts = each.formatToParts(date), value = parts.find(({ type }) => type === "month")?.value ?? "", half = halfOf(parts.find(({ type }) => type === "dayPeriod")?.value ?? "");
        const name = /\d/.test(plain(value)) ? "" : longest(wordsOf(value));
        // Hebrew writes "in January" as one word, Japanese the day and its weekday: the words count as they stand.
        for (const word of wordsOf(each.format(date))) if (name.length > 1 && word.includes(name)) months.set(word, month); else if (word !== half) words.add(word);
        if (name.length < 2) continue;
        months.set(name, month);
        if (name.length > 3) full.set(name, month);
      }
    }
    for (const word of wordsOf(new Date(Date.UTC(2025, 0, 15, 9)).toLocaleString(tag, { timeZone: "UTC", hour12: false }))) if (!months.has(word)) words.add(word);
    for (let at = 0; at < 7; at++) for (const each of [whole[0], names[3]]) for (const word of wordsOf(each.format(new Date(Date.UTC(2025, 0, 6 + at, 9))))) if (!months.has(word)) words.add(word);
    for (let hour = 0; hour < 24; hour++) for (const each of [halved, whole[1]]) {
      const parts = each.formatToParts(new Date(Date.UTC(2025, 0, 6, hour))), half = halfOf(parts.find(({ type }) => type === "dayPeriod")?.value ?? ""), shown = Number(plain(parts.find(({ type }) => type === "hour")?.value ?? ""));
      if (half && Number.isFinite(shown)) halves.set(`${half} ${shown % 12}`, hour);
    }
    for (const key of halves.keys()) words.delete(key.split(" ")[0]);
    const order = whole[4].formatToParts(new Date()).flatMap(({ type }) => type === "day" || type === "month" || type === "year" ? [type] : []);
    const clock = whole[2].format(new Date(Date.UTC(2025, 0, 6, 11, 22, 33)));
    if (order.length === 3) found = { tag, months, full: [...full], words, halves, order, dotted: /11\.22\.33/.test(plain(clock)) };
  } catch { /* A browser without this language reads the others. */ }
  known.set(tag, found);
  return found;
}

/** A day of the Persian calendar as one of ours; null for one that does not exist. */
export function persianDay(year: number, month: number, day: number): [number, number, number] | null {
  if (month < 1 || month > 12 || day < 1 || day > (month < 7 ? 31 : 30)) return null;
  // Leap years come eight times in 33 years; the rule holds from 1178 to 1633.
  const since = year - 979, days = 365 * since + Math.floor(since / 33) * 8 + Math.floor((since % 33 + 3) / 4) + (month < 7 ? (month - 1) * 31 : (month - 7) * 30 + 186) + day - 1;
  const at = new Date(Date.UTC(1600, 2, 20) + days * 86_400_000);
  if (month === 12 && day === 30) { const next = persianDay(year + 1, 1, 1)!; if (Date.UTC(next[0], next[1] - 1, next[2]) === at.getTime()) return null; }
  return [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()];
}

const COLON = /(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?!\d)/, HOURS = /(\d{1,2}) ?h ?(\d{2})(?: min)?(?: (\d{2}) s)?(?!\d)/, DOTTED = /(?<![\d.])(\d{1,2})\.(\d{2})(?:\.(\d{2}))?(?![\d.])(?=[^\d]*$)/;
const two = (value: number) => String(value).padStart(2, "0");

/** The text as "2025-03-03 08:12:00" where it is a date of this language, else null. */
function read(value: string, of: Language): string | null {
  let text = plain(value), clock = "";
  const time = COLON.exec(text) ?? HOURS.exec(text) ?? (of.dotted ? DOTTED.exec(text) : null);
  let half = "";
  if (time) {
    text = `${text.slice(0, time.index)} ${text.slice(time.index + time[0].length)}`;
    let hour = Number(time[1]);
    // The half of the day stands beside the clock: "8:12 μ.μ.", "오전 8:12".
    for (const each of new Set([...of.halves.keys()].map((key) => key.split(" ")[0]))) {
      const written = new RegExp(`(?<![\\p{L}\\p{M}])${[...each].join("[. ]{0,2}")}\\.?(?![\\p{L}\\p{M}])`, "u"), match = written.exec(text);
      if (match && each.length > half.length) half = each;
    }
    if (half) {
      const whole = of.halves.get(`${half} ${hour % 12}`);
      if (whole === undefined || hour > 12) { if (hour <= 12) return null; } else hour = whole;
      text = text.replace(new RegExp(`(?<![\\p{L}\\p{M}])${[...half].join("[. ]{0,2}")}\\.?(?![\\p{L}\\p{M}])`, "u"), " ");
    }
    if (hour > 23 || Number(time[2]) > 59 || Number(time[3] ?? 0) > 59) return null;
    clock = ` ${two(hour)}:${time[2]}:${time[3] ?? "00"}`;
  }
  let month = 0;
  for (const word of text.match(WORD) ?? []) {
    let named = of.months.get(word);
    if (named === undefined && word.length >= 3 && !of.words.has(word)) { const begun = new Set(of.full.filter(([name]) => name.startsWith(word)).map(([, at]) => at)); if (begun.size === 1) [named] = begun; }
    if (named !== undefined && (!month || month === named)) month = named; else if (!of.words.has(word)) return null;
  }
  const numbers = text.match(/\d+/g) ?? [];
  if (numbers.length !== (month ? 2 : 3) || numbers.some((each) => each.length === 3 || each.length > 4)) return null;
  const order = month ? of.order.filter((field) => field !== "month") : of.order, long = numbers.findIndex((each) => each.length === 4);
  if (long > 0 && long < numbers.length - 1) return null;
  const fields = long < 0 || order[long] === "year" ? order : long === 0 ? ["year", ...month ? [] : ["month"], "day"] : month ? ["day", "year"] : ["day", "month", "year"];
  const by = (field: Field) => Number(numbers[fields.indexOf(field)]);
  let year = by("year"), day = by("day");
  if (!month) month = by("month");
  if (year < 100) year += of.tag === "fa" ? 1400 : 2000;
  if (year >= 2443 && year < 2643) year -= 543;
  if (year >= 1300 && year < 1500) { const ours = persianDay(year, month, day); if (!ours) return null; [year, month, day] = ours; }
  const at = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year < 2100 && at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? `${year}-${two(month)}-${two(day)}${clock}` : null;
}

/**
 * Round QZ: whether any language could read the value as a date, by its numbers alone: a day and a year, or all three, beside
 * the clock. "CLM-2025-00123" cannot be one, but had the months of all sixty languages looked up, 0.7 s before a log opened.
 */
function numbersOfDate(value: string): boolean {
  const text = plain(value), time = COLON.exec(text) ?? HOURS.exec(text), without = (found: RegExpExecArray | null) => found ? `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}` : text;
  return (time ? [without(time)] : [text, without(DOTTED.exec(text))]).some((left) => {
    const numbers = left.match(/\d+/g) ?? [];
    return (numbers.length === 2 || numbers.length === 3) && !numbers.some((each) => each.length === 3 || each.length > 4) && numbers.filter((each) => each.length === 4).length < 2;
  });
}

export interface LocalDates { /** "Russian". */ language: string; read: (value: string) => string | null }
const YEAR_OR_CLOCK = /(?:^|\D)(?:19\d\d|20\d\d|1[34]\d\d|25\d\d)(?!\d)|\d{1,2} ?[:h.] ?\d{2}/;

/** The language all of these values are dates of, or null. Values that need none ("2025-03-03") are for others to read. */
export function localDates(values: readonly string[]): LocalDates | null {
  const kinds = [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 200);
  if (kinds.length < 2) return null;
  const like = kinds.filter((value) => { const text = plainDigits(value); return value.length <= 70 && /\p{L}/u.test(text) && YEAR_OR_CLOCK.test(text) && (text.match(/\d+/g) ?? []).length >= 2; }).length;
  if (like < kinds.length * 0.95 || kinds.filter(numbersOfDate).length < kinds.length * 0.95) return null;
  let best: { of: Language; count: number } | null = null;
  for (const tag of LANGUAGES) {
    const of = language(tag);
    if (!of || read(kinds[0], of) === null && read(kinds[1], of) === null) continue;
    const count = kinds.filter((value) => read(value, of) !== null).length;
    if (count > (best?.count ?? 0)) best = { of, count };
    if (count === kinds.length) break;
  }
  if (!best || best.count < kinds.length * 0.95) return null;
  const { of } = best;
  return { language: new Intl.DisplayNames(["en"], { type: "language" }).of(of.tag.split("-")[0]) ?? of.tag, read: (value) => read(value, of) };
}

const PERSIAN = /^(1[34]\d\d)([/.-])(\d{1,2})\2(\d{1,2})(?=$|[ T,])/;
/** "1403/12/13 08:12" as a date of ours, or null. */
export function persianDate(value: string): string | null {
  const found = PERSIAN.exec(value), ours = found && persianDay(Number(found[1]), Number(found[3]), Number(found[4]));
  return ours ? `${ours[0]}-${two(ours[1])}-${two(ours[2])}${value.slice(found![0].length).replace(/^,/, "").replace(/^ +/, " ")}` : null;
}
