// Round LM-C120: a day and a time of day for each step.
//
//   Order  Received date  Received time  Packed date  Packed time
//   O-1    2025-03-03     08:15          2025-03-04   10:40
//
// One such pair of a table is joined where the columns are chosen (csv-date-time.ts). With a pair for each step the table is
// one row a case, and what was offered was the first pair as the time of a step nobody could name. Each pair is one column
// here, under the step's name, which is then read as a milestone like any other.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { clockMilestones, milestoneColumns } from "./csv-milestones";

const DAY_WORD = /(?:^|[\s_-])(?:date|datum|day|tag|fecha|data)(?=$|[\s_-])/iu, CLOCK_WORD = /(?:^|[\s_-])(?:time|zeit|uhrzeit|clock|hora|heure|tijd|ora)(?=$|[\s_-])/iu;
/** The start and the end of one step, or two views of it, are read together elsewhere. */
const NO_STEP = /^(?:start(?:ed)?|end(?:ed)?|begin|began|finish(?:ed)?|stop|from|to|von|bis|beginn?|ende|in|out|planned|plan|actual|due|soll|ist|scheduled|target|event|entry)$/i;
const stemOf = (name: string, word: RegExp) => word.test(name) ? name.replace(word, " ").replace(/[\s_-]+/g, " ").trim() : null;
const midnight = (value: string) => value.replace(/[ T]00:00(?::00(?:\.0+)?)?$/, "");

export interface StepClock { name: string; day: number; clock: number }

/** What each row is of: "Reservation ID" beside "Date" and "Time", which are when it is for. */
const ROW_OF = /^(?:.*[\s_-])?(reservation|booking|appointment|visit|event|session|class|lesson|delivery|inspection|viewing|interview|meeting|termin|buchung|reservierung)[\s_-]*(?:id|no|nr|number|ref|reference|code|key|#)?\.?$/i;
/**
 * Round LM-C244: a restaurant's or a clinic's list (SevenRooms) has the day and the time of the visit apart and the other moments whole ("Created",
 * "Seated Time", "Left Time"). It opened with one step a case, as the first two were taken for the time of the row.
 */
function ownClock(names: readonly string[], rows: readonly (readonly string[])[], cells: (at: number) => string[]): StepClock | null {
  const day = names.findIndex((name) => /^(?:date|datum|fecha|data)$/i.test(name.trim())), clock = names.findIndex((name) => /^(?:time|zeit|uhrzeit|hora|heure|tijd|ora)$/i.test(name.trim()));
  const whole = (at: number) => { const values = cells(at); return values.length >= rows.length * 0.2 && values.filter((value) => /\d[-./]\d.*\d:\d\d/.test(value)).length >= values.length * 0.95; };
  if (day < 0 || clock < 0 || rows.length < 10 || cells(day).length < rows.length || cells(clock).length < rows.length || !cells(clock).every(looksLikeTimeOfDay) || !cells(day).every((value) => looksLikeDateOnly(midnight(value))) || names.filter((_, at) => whole(at)).length < 2) return null;
  const of = names.flatMap((name, at) => { const word = ROW_OF.exec(name.trim())?.[1]; return word && new Set(cells(at)).size === rows.length ? [word] : []; })[0], name = of && `${of.charAt(0).toUpperCase()}${of.slice(1)} time`;
  if (!name || names.includes(name)) return null;
  const sheet = milestoneColumns(names.map((own, at) => at === day ? name : own), rows.map((row) => row.map((value, at) => at === day ? `${midnight(value.trim())} ${(row[clock] ?? "").trim()}` : at === clock ? "" : value)));
  return sheet?.caseColumn && sheet.dates.some((date) => date.name === name && date.step) && sheet.dates.filter((date) => date.step).length >= 3 ? { name, day, clock } : null;
}

/** The steps with a day and a time of day in a column each; empty where fewer than two have them. */
export function stepClocks(names: readonly string[], rows: readonly (readonly string[])[]): StepClock[] {
  const cells = (at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  const all = (at: number, is: (value: string) => boolean) => { const values = cells(at); return values.length > 0 && values.filter(is).length >= values.length * 0.95; };
  const found: StepClock[] = [];
  names.forEach((name, clock) => {
    const stem = stemOf(name, CLOCK_WORD);
    if (!stem || stem.split(" ").every((word) => NO_STEP.test(word))) return;
    const same = (other: string | null) => other !== null && other.toLowerCase() === stem.toLowerCase();
    const day = names.findIndex((other, at) => at !== clock && (same(stemOf(other, DAY_WORD)) || same(other.trim())));
    if (day < 0 || found.some((pair) => pair.day === day) || !all(clock, looksLikeTimeOfDay) || !all(day, (value) => looksLikeDateOnly(midnight(value)))) return;
    found.push({ name: stem, day, clock });
  });
  if (!found.length) { const own = ownClock(names, rows, cells); return own ? [own] : []; }
  if (found.length < 2 || !found.every(({ name }, at) => !names.some((other, own) => own !== found[at].day && other.trim().toLowerCase() === name.toLowerCase()))) return [];
  // Round LM-C242: a restaurant's reservations (OpenTable) have "Visit Date", "Visit Time", "Created Date" and "Created Time", and "Seated Time" and
  // "Done Time" on the day of the visit. Joined, the pairs left these without a day; the sheet is read whole, each time on its day.
  const alone = names.some((_, at) => !found.some((pair) => pair.day === at || pair.clock === at) && cells(at).length >= Math.max(3, rows.length * 0.2) && all(at, looksLikeTimeOfDay));
  const sheet = alone ? clockMilestones(names, rows.map((row) => [...row])) : null;
  return sheet && found.every(({ clock }) => sheet.dates.some((date) => date.name === names[clock])) ? [] : found;
}

const read = new WeakMap<File, string[]>();
export function keepStepClocks(from: File, to: File): void { const names = read.get(from); if (names) read.set(to, names); }

/** The table with each step's day and time in one column, or null for one that needs none. */
export async function fileWithStepClocks(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), pairs = stepClocks(names, lines.map((row) => csvHeaderNames(row, delimiter)));
  if (!pairs.length) return null;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const clocks = new Set(pairs.map(({ clock }) => clock));
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = [...csvHeaderNames(record, delimiter)];
    for (const { name, day, clock } of pairs) values[day] = row ? [midnight((values[day] ?? "").trim()), (values[day] ?? "").trim() && (values[clock] ?? "").trim()].filter(Boolean).join(" ") : name;
    return values.flatMap((value, at) => clocks.has(at) ? [] : [cell(value ?? "")]).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, pairs.map(({ name }) => name));
  return written;
}

/** What is said of a table read so, "" for any other. */
export function stepClocksText(file: File | null | undefined): string {
  const names = file && read.get(file);
  if (!names) return "";
  if (names.length === 1) return `The date and the time of day of each row stand in two columns; they are read as one, “${names[0]}”.`;
  const shown = names.slice(0, 4).map((name) => `“${name}”`), rest = names.length - shown.length, list = [...shown, ...(rest ? [`${rest} more`] : [])];
  return `The day and the time of day of ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]} stand in two columns each; they are read as one.`;
}
