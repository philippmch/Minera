// Round LM-C310: how long until each thing happened, and whether it did.
//
//   id    rec  rec.s   ae  ae.s   rel  rel.s   srv  srv.s
//    1     22      1  995     0   995      0   995      0
//    2     29      1   12     1   422      1   579      1
//
// Doctors and insurers keep what became of each patient or policy so: the days from the transplant to the recovery, the relapse
// and the death, and beside each a 1 where it came and a 0 where the patient had only been watched for so long. Such a table opened
// with the kind of the donor as its only step, and no time. Each thing that happened is a step of its row here, on a made-up day.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { MADE_UP_DAY } from "./made-up-day";
import { SEEN_UNTIL } from "./step-durations";

const DAY = 86_400_000;
const UNITS: ReadonlyArray<readonly [unit: string, ms: number, word: RegExp]> = [["years", 365.25 * DAY, /^(?:years?|yrs?|jahre?)$/], ["months", 365.25 / 12 * DAY, /^(?:months?|mos?|monate?)$/], ["weeks", 7 * DAY, /^(?:weeks?|wochen?)$/], ["hours", DAY / 24, /^(?:hours?|hrs?|stunden?)$/], ["days", DAY, /^(?:days?|tage?)$/]];
const TIME_WORD = /^(?:time|times|t|to|until|till|zeit|bis|date|day|dt)$/, FLAG_WORD = /^(?:status|stat|s|event|ev|flag|ind|indicator|observed|occurred|happened|censor|censored|cens|delta|yn)$/;
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);
/** "0", "1", "no", "yes", and cBioPortal's "0:LIVING", "1:DECEASED": whether it happened; null for anything else. */
const happened = (value: string): boolean | null => { const said = /^(?:(0|no|n|false)|(1|yes|y|true))(?:\.0+)?(?::.*)?$/i.exec(value.trim()); return said ? said[2] !== undefined : null; };
const amount = (value: string): number => /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.trim().replace(",", ".")) : NaN;
const EMPTY = /^(?:|na|n\/a|nan|null|\.|-)$/i;

export interface UntilPlan { /** What happened, the column of how long until then, and the one that says whether. */ steps: ReadonlyArray<{ name: string; time: number; flag: number }>; unit: string; ms: number; /** The unit is not named, only supposed. */ supposed: boolean; kept: readonly number[]; stepName: string; timeName: string }

/** The pairs of a table with a row a case, or null for any other: two things at least whose time and whose 0 or 1 stand under one name. */
export function untilPlan(names: readonly string[], rows: readonly (readonly string[])[]): UntilPlan | null {
  if (rows.length < 5 || names.length < 5) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter((value) => !EMPTY.test(value)));
  if (cells.some((own) => own.length > 0 && own.filter(looksLikeDate).length >= own.length * 0.5)) return null;
  const flags = names.flatMap((_, at) => cells[at].length >= rows.length * 0.5 && cells[at].every((value) => happened(value) !== null) ? [at] : []);
  const times = names.flatMap((_, at) => cells[at].length >= rows.length * 0.5 && new Set(cells[at]).size > 5 && cells[at].every((value) => !Number.isNaN(amount(value))) ? [at] : []);
  const without = (own: readonly string[], is: (word: string) => boolean) => own.length > 1 ? own.filter((word) => !is(word)).join(" ") : own.join(" "), timeWord = (word: string) => TIME_WORD.test(word) || UNITS.some(([, , unit]) => unit.test(word));
  /** "srv" of "srvstat", which was written as one word. */
  const glued = (name: string, ending: RegExp) => { const own = words(name).join(" "); return own.length > 4 ? own.replace(ending, "") : own; };
  const stem = (at: number, flag: boolean) => [without(words(names[at]), flag ? (word) => FLAG_WORD.test(word) : timeWord), glued(names[at], flag ? /(?:status|stat)$/ : /time$/)];
  const taken = new Set<number>(), steps = flags.flatMap((flag) => {
    const own = stem(flag, true).filter((name) => name !== words(names[flag]).join(" ")), time = times.find((at) => !taken.has(at) && stem(at, false).some((name) => name && own.includes(name)));
    if (time === undefined) return [];
    taken.add(time);
    const said = stem(time, false).find((name) => own.includes(name))!;
    return [{ name: said.charAt(0).toUpperCase() + said.slice(1), time, flag }];
  });
  if (steps.length < 2) return null;
  // A row for each: whoever it is comes once.
  const used = new Set(steps.flatMap(({ time, flag }) => [time, flag])), kept = names.flatMap((_, at) => used.has(at) ? [] : [at]);
  if (!kept.some((at) => cells[at].length === rows.length && new Set(cells[at]).size === rows.length)) return null;
  const named = UNITS.find(([, , unit]) => steps.some(({ time }) => words(names[time]).some((word) => unit.test(word)))), free = (...wanted: string[]) => wanted.find((name) => !names.some((own) => own.trim().toLowerCase() === name.toLowerCase())) ?? `${wanted[0]} (made up)`;
  return { steps, unit: named?.[0] ?? "days", ms: named?.[1] ?? DAY, supposed: !named, kept, stepName: free("Step", "Activity"), timeName: free("Date", "Time") };
}

/** The first step of each row: the day from which it is counted. */
export const COUNTED_FROM = "Start";
const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with a row for each thing that happened, from the day it is counted from. */
export function withStepsUntil(text: string, delimiter: string, plan: UntilPlan): string {
  const [names, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter)), start = Date.parse(`${MADE_UP_DAY}T00:00:00Z`);
  const on = (time: number) => { const at = new Date(start + Math.round(time * plan.ms / 1000) * 1000).toISOString(); return at.endsWith("T00:00:00.000Z") ? `${at.slice(0, 10)} 00:00:00` : at.slice(0, 19).replace("T", " "); };
  const lines = [[...plan.kept.map((at) => names[at]), plan.stepName, plan.timeName, SEEN_UNTIL]];
  for (const row of rows) {
    const own = plan.kept.map((at) => row[at] ?? ""), all = plan.steps.map(({ name, time, flag }) => ({ name, time: amount(row[time] ?? ""), so: happened(row[flag] ?? "") === true })).filter(({ time }) => !Number.isNaN(time));
    const came = [{ name: COUNTED_FROM, time: 0 }, ...all.filter(({ so }) => so).sort((a, b) => a.time - b.time)], seen = Math.max(0, ...all.map(({ time }) => time));
    came.forEach(({ name, time }, at) => lines.push([...own, name, on(time), at === came.length - 1 && seen > time ? on(seen) : ""]));
  }
  return `${lines.map((values) => values.map((value) => cell(value, delimiter)).join(delimiter)).join("\n")}\n`;
}

const read = new WeakMap<File, { plan: UntilPlan; columns: string[] }>();
export function keepStepsUntil(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with a row for each thing that happened, or null for one that does not say how long until then. */
export async function fileWithStepsUntil(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 1000), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), plan = untilPlan(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!plan) return null;
  const written = await fileRewrittenInPieces(file, (text) => withStepsUntil(text, delimiter, plan));
  read.set(written, { plan, columns: names });
  return written;
}

/** What is said of a table read so, or null. */
export function stepsUntilText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const { plan, columns } = found, [first] = plan.steps, day = new Date(`${MADE_UP_DAY}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `This table says of each row how long it was until something happened (“${columns[first.time]}”) and whether it did (“${columns[first.flag]}”). The ${plan.steps.length} things it says so of are read as steps after a “${COUNTED_FROM}”, where they happened. The numbers are read as ${plan.unit}${plan.supposed ? ", as the file names no unit" : ""}, on made-up days from ${day} on: how long things took is right, the dates mean nothing.`;
}
