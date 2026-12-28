// Round LM-C64: cells that hold how long something took.
//
// Machine logs, call lists and timesheets write a step's start and the time
// it took ("Duration (min)", "0:54:48", "1h 30m") instead of its end, and
// time-in-status reports a duration for each status. The forms they use are
// read here; a bare number needs its unit from the column's name ("Dauer
// (Std)", "duration_seconds") or from the person.

export type DurationUnit = "ms" | "s" | "min" | "h" | "d";
export const DURATION_UNIT_SECONDS: Readonly<Record<DurationUnit, number>> = { ms: 0.001, s: 1, min: 60, h: 3600, d: 86400 };
export const DURATION_UNIT_WORDS: Readonly<Record<DurationUnit, string>> = { ms: "milliseconds", s: "seconds", min: "minutes", h: "hours", d: "days" };

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const UNIT_WORDS: ReadonlyArray<[RegExp, DurationUnit | "w"]> = [
  [/^(ms|msecs?|millis|milliseconds?|millisekunden?)$/, "ms"],
  [/^(s|secs?|seconds?|sek|sekunden?|secondes?|segundos?)$/, "s"],
  [/^(m|mins?|minutes?|minuten?|minutos?)$/, "min"],
  [/^(h|hrs?|hours?|std|stdn|stunden?|heures?|horas?|uur)$/, "h"],
  [/^(d|days?|tage?n?|jours?|j|dias?|dagen|dag)$/, "d"],
  [/^(w|wks?|weeks?|wochen?)$/, "w"],
];
const unitOf = (word: string) => UNIT_WORDS.find(([pattern]) => pattern.test(plain(word).replace(/\.$/, "")))?.[1];

/** A bare number, with a decimal point or comma. */
const BARE = /^\d+(?:[.,]\d+)?$|^\d{1,3}(?:,\d{3})+\.\d+$/;
/** "1:30:00", "26:05", "1 day, 2:03:04", pandas' "0 days 00:54:48.250000". */
const CLOCK = /^(?:(\d+)\s*(?:d|days?|tage?)[ ,]+)?(\d{1,5}):([0-5]\d)(?::([0-5]\d)(?:[.,](\d+))?)?$/i;
/** ISO 8601's "P1DT2H30M". */
const ISO = /^P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;
const PART = /(\d+(?:[.,]\d+)?)\s*([a-z\u00c0-\u024f]+\.?)/giu;

/** What a report writes where there is no duration. */
export const NO_DURATION = /^(?:-+|\u2013|\u2014|n\/?a|none|null|nan)?$/i;

const number = (text: string) => Number(/^\d{1,3}(?:,\d{3})+\./.test(text) ? text.replace(/,/g, "") : text.replace(",", "."));

const separated = (name: string) => plain(name.replace(/([a-z])([A-Z])/g, "$1 $2"));
/** How long the step itself took ("Duration", "Handle Time", "Bearbeitungszeit", a timesheet's "Hours"). */
const TOOK_NAME = /durat|durac|duree|dauer|duur|elapsed|laufzeit|run ?time|(handle|handling|processing|process|service|talk|work|working|cycle|treatment|execution)[ _]?time|bearbeitungszeit|time (spent|taken|worked)|aufwand|(^|[^a-z])took([^a-z]|$)|^(minutes|hours|seconds|mins|hrs|std|stunden|minuten)( worked)?$|worked/;
/** A time that is not the step's own: a wait, a plan, a total. */
const OTHER_NAME = /wait|queue|hold|idle|wart|liege|plan|soll|target|sla([^a-z]|$)|estimat|expect|remain|total|gesamt|sum(me)?([^a-z]|$)|since|until|(^|[^a-z])age([^a-z]|$)|lead|break|pause/;
export const tookName = (name: string): boolean => TOOK_NAME.test(separated(name)) && !OTHER_NAME.test(separated(name));
/** A column of clock-like cells ("0:03:10") named for how long something took or waited, not for a time of day. */
export const spanName = (name: string): boolean => TOOK_NAME.test(separated(name)) || /(wait|waiting|queue|hold|idle|lead|break|pause)[a-z]*[ _]?(time|zeit)?/.test(separated(name));

/** How a column's durations are read: the unit of its bare numbers (null: not known), and the hours a "day" counts. */
export interface DurationReading { unit: DurationUnit | null; dayHours: 24 | 8 }

/** A duration cell in seconds; null for an empty cell or one that does not read. With "min" as the unit "5:12" is minutes and seconds, otherwise hours and minutes. */
export function durationSeconds(text: string, reading: DurationReading): number | null {
  const value = text.trim();
  if (NO_DURATION.test(value)) return null;
  if (BARE.test(value)) return reading.unit === null ? null : number(value) * (reading.unit === "d" ? reading.dayHours * 3600 : DURATION_UNIT_SECONDS[reading.unit]);
  const day = reading.dayHours * 3600, week = reading.dayHours === 8 ? 5 * day : 7 * day;
  const clock = CLOCK.exec(value);
  if (clock) {
    const [, days, a, b, c, fraction] = clock;
    const head = Number(a), tail = Number(b);
    const wall = c !== undefined ? head * 3600 + tail * 60 + Number(c) + (fraction ? Number(`0.${fraction}`) : 0) : reading.unit === "min" && !days ? head * 60 + tail : head * 3600 + tail * 60;
    return Number(days ?? 0) * day + wall;
  }
  const iso = value.length > 2 && !/T$/i.test(value) ? ISO.exec(value) : null;
  if (iso) return Number(iso[1] ?? 0) * week + Number(iso[2] ?? 0) * day + Number(iso[3] ?? 0) * 3600 + Number(iso[4] ?? 0) * 60 + Number(iso[5] ?? 0);
  if (value.replace(PART, "").replace(/,|&|\band\b|\bund\b|\bet\b/gi, "").trim() !== "") return null;
  let seconds = 0;
  for (const [, amount, word] of value.matchAll(PART)) {
    const unit = unitOf(word);
    if (!unit) return null;
    seconds += number(amount) * (unit === "w" ? week : unit === "d" ? day : DURATION_UNIT_SECONDS[unit]);
  }
  return seconds;
}

/** The unit a column's name gives its numbers ("Duration (min)", "duration_seconds", "Dauer in Std.", "elapsedMs"); null when it names none. */
export function unitOfName(name: string): DurationUnit | null {
  const words = plain(name.replace(/([a-z])([A-Z])/g, "$1 $2")).split(/[^a-z]+/).filter(Boolean);
  const bracket = /[([]\s*(?:in\s+)?([a-z.]+)\s*[)\]]\s*$/.exec(plain(name))?.[1];
  const found = (bracket ? unitOf(bracket) : undefined) ?? (words.length > 1 || words[0]?.length > 3 ? unitOf(words[words.length - 1]) : undefined);
  return found && found !== "w" ? found : null;
}

/** A column name without the unit it ends in ("Open (hours)" -> "Open", "open_hours" -> "open"). */
export function withoutUnit(name: string): string {
  const cut = name.replace(/\s*[([]\s*(?:in\s+)?([^)\]]+?)\s*[)\]]\s*$/i, (all, word: string) => unitOf(word) ? "" : all)
    .replace(/[\s_-]+(?:in[\s_]+)?([a-z]+\.?)$/i, (all, word: string) => word.length > 1 && unitOf(word) ? "" : all).trim();
  return cut || name;
}

/** What the sampled cells of a column are as durations. */
export interface DurationColumn {
  /** Its cells carry their unit ("1h 30m", "0:54:48"). */
  written: boolean;
  /** Only colons ("08:30"), which a time of day looks like too. */
  clock: boolean;
  /** Some cell is a two-part "a:b": hours and minutes, or minutes and seconds. */
  twoPart: boolean;
  reading: DurationReading;
  /** The non-empty cells, and the largest in seconds (of bare numbers without a unit, the number). */
  filled: number;
  largest: number;
}

/** How a column's cells read as durations, or null when a cell in twenty does not. */
export function durationColumn(name: string, cells: readonly string[]): DurationColumn | null {
  const values = cells.map((cell) => cell.trim()).filter((cell) => !NO_DURATION.test(cell));
  if (!values.length) return null;
  const bare = values.filter((value) => BARE.test(value)).length;
  // "0" stands among written durations for none.
  const numbers = bare === values.length;
  const reading: DurationReading = { unit: unitOfName(name), dayHours: 24 };
  const trial: DurationReading = { unit: reading.unit ?? "s", dayHours: 24 };
  const read = values.map((value) => durationSeconds(value, trial));
  if (read.filter((seconds) => seconds !== null).length < values.length * 0.95) return null;
  if (!numbers && values.some((value) => BARE.test(value) && Number(value) !== 0)) { if (reading.unit === null) return null; }
  // Jira and its reports count a working day of 8 hours: "3d 7h" never holds 8 hours or more beside its days.
  const dayAndHours = values.flatMap((value) => { const match = /\d\s*d\w*[ ,]+(\d+)\s*h/i.exec(value); return match ? [Number(match[1])] : []; });
  if (dayAndHours.length >= 20 && dayAndHours.every((hours) => hours < 8)) reading.dayHours = 8;
  return { written: !numbers, clock: values.every((value) => CLOCK.test(value) || BARE.test(value)) && !numbers, twoPart: values.some((value) => /^\d+:\d\d$/.test(value)),
    reading, filled: values.length, largest: read.reduce<number>((most, seconds) => Math.max(most, seconds ?? 0), -Infinity) };
}

const two = (value: number) => String(value).padStart(2, "0");
/** A wall time in ms (as changeTime reads it, the offset not applied) as "2025-03-03 08:14:00", with the zone it was written with. */
export function wallTimeText(ms: number, zone = ""): string {
  const time = new Date(Math.round(ms)), fraction = time.getUTCMilliseconds();
  return `${time.getUTCFullYear()}-${two(time.getUTCMonth() + 1)}-${two(time.getUTCDate())} ${two(time.getUTCHours())}:${two(time.getUTCMinutes())}:${two(time.getUTCSeconds())}${fraction ? `.${String(fraction).padStart(3, "0")}` : ""}${zone}`;
}
/** The offset an ISO time ends in ("+01:00", "Z"), or "". */
export const writtenZone = (text: string): string => /^\d{4}-\d{1,2}-\d{1,2}[T ].*?(Z|[+-]\d{2}(?::?\d{2})?)$/i.exec(text.trim())?.[1] ?? "";
