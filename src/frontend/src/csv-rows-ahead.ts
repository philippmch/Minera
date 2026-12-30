// Round LM-C273: rows of what is still to come.
//
//   CV/2025/00812;Defence filed;03/11/2025 10:12;Registry
//   CV/2025/00812;Hearing;22/01/2026 10:30;Judge Osei
//
// A court's list, a clinic's or a field service's holds the appointments already made beside what has happened: exported at the end of
// November, it has hearings until April. Read as events they moved the log's end into April. 824 cases "stopped early", of the open ones none
// was "still running", and "since October cases take 48 days less" was told of a court where nothing had changed, as those cases were taken for
// over at a hearing nobody has held yet. Such rows are left out as the table opens, with a way back to all of them.
//
// They are told by the day all else ends: up to it cases begin and go on as ever, after it there is nothing but one or two kinds of rows, which
// before that day were mostly followed by other steps and now never are. A log that is only slow to finish ("Paid" sixty days on) has
// steps that end its cases at any time, and dies away. And whatever lies after today has not happened.
import { csvHeaderLine, csvHeaderNames } from "./app-logic";
import { CellRows, eachOnce } from "./csv-cells";
import { completeRecordsEnd, fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import type { OrderColumns } from "./csv-newest-first";
import { keepStepsTogether } from "./csv-step-marks";
import { inChunks, inSlices, nextTurn, type Slices } from "./slices";
import { ascending } from "./sorted";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** The rows of a table: which case and step each is of, and when (ms, NaN where that can't be read). */
export interface DatedRows { cases: readonly number[]; steps: readonly number[]; times: readonly number[]; names: readonly string[] }

const DAY = 86_400_000;
/** A filler such as 9999-12-31 is no appointment (far-dates.ts). */
const YEARS_AHEAD = 5 * 366 * DAY;
/** The rows it takes to say how a log goes, and those that must lie ahead. */
const FEWEST_ROWS = 200, FEWEST_AHEAD = 5;
/** The kinds of steps that may lie ahead, beside so many others at least. */
const MOST_STEPS = 4, FEWEST_OTHERS = 3;
/** The last days looked at: a part of the log's time, held against as long a time before, five times over. */
const LAST_PART = 0.05, LEAST_DAYS = 2, MOST_DAYS = 21, BEFORE = 5, AT_PACE = 0.4;
/** Up to its last moments: a fifth of that. And the rows of other steps that as long a time as lies ahead would have had. */
const LAST_MOMENTS = 0.2, MISSING = 20;
/** The part of those steps that others came after while the log ran, and how many it takes to see it. */
const GOES_ON = 0.5, SEEN = 20;
/** The part of the rows that must have happened: a file moved in time lies ahead as a whole. */
const HAPPENED = 0.6;

/**
 * Round LM-C280: a hotel's complaints come in on Saturdays too and the system closes them on Sundays, while its managers are off: exported on a
 * Sunday evening, the last weekend was "still to come" and left out. The longest pause the other steps make again and again: the third longest.
 * Only of those done until the last day: a step that had stopped before says nothing of the days after it.
 */
function usualPause(times: readonly number[]): number {
  const sorted = ascending(times), longest = [0, 0, 0];
  for (let at = 1; at < sorted.length; at++) { const pause = sorted[at] - sorted[at - 1]; if (pause > longest[2]) { longest[2] = pause; longest.sort((a, b) => b - a); } }
  return longest[2];
}
/** What lies ahead reaches at least so much further than such a pause. */
const PAUSES = 1.25;

/** When all else ends: rows after it are ahead. `today`: that is only the present day. */
export interface LogStop { at: number; today?: true }

/** The time after which a table's rows are still to come, or null where none is. */
export function rowsAhead({ cases, steps, times, names }: DatedRows, now: number, /** Files put together end at days of their own. */ joined = false): LogStop | null {
  const latest = now + YEARS_AHEAD, known = times.flatMap((time, row) => time > 0 && time < latest ? [row] : []);
  if (known.length < FEWEST_ROWS) return null;
  const last = new Float64Array(names.length).fill(-Infinity), enough = (at: number) => { const ahead = known.reduce((sum, row) => sum + Number(times[row] > at), 0); return ahead >= FEWEST_AHEAD && ahead <= (1 - HAPPENED) * known.length; };
  let first = Infinity;
  for (const row of known) { if (times[row] > last[steps[row]]) last[steps[row]] = times[row]; if (times[row] < first) first = times[row]; }
  const ending = [...last.keys()].filter((step) => last[step] > -Infinity).sort((a, b) => last[b] - last[a]);
  for (let ahead = 1; !joined && ahead <= MOST_STEPS && ending.length - ahead >= FEWEST_OTHERS; ahead++) {
    const at = last[ending[ahead]];
    if (last[ending[ahead - 1]] <= at + DAY || !enough(at)) continue;
    const wide = Math.min(MOST_DAYS * DAY, Math.max(LEAST_DAYS * DAY, LAST_PART * (at - first))), later = new Set(ending.slice(0, ahead)), counts = new Array<number>(BEFORE + 1).fill(0), seen = new Set<number>(), over = new Map<number, number>();
    let lately = 0;
    for (const row of known) {
      if (later.has(steps[row])) continue;
      const back = Math.floor((at - times[row]) / wide);
      if (back <= BEFORE) counts[back]++;
      if (at - times[row] <= LAST_MOMENTS * wide) lately++;
      if (back < 2) seen.add(steps[row]);
      if (!(over.get(cases[row])! >= times[row])) over.set(cases[row], times[row]);
    }
    // All else goes on as ever up to that day.
    const usual = ascending(counts.slice(1))[BEFORE >> 1];
    if (counts[0] < FEWEST_AHEAD || counts[0] < AT_PACE * usual || lately < AT_PACE * LAST_MOMENTS * usual || usual * (last[ending[0]] - at) < MISSING * wide || 2 * seen.size < ending.length - ahead) continue;
    let done = 0, followed = 0;
    for (const row of known) if (later.has(steps[row]) && times[row] <= at - wide) { done++; if (over.get(cases[row])! > times[row]) followed++; }
    if (done >= SEEN && followed >= GOES_ON * done && last[ending[0]] - at > PAUSES * usualPause(known.flatMap((row) => later.has(steps[row]) || last[steps[row]] < at - DAY ? [] : [times[row]]))) return { at };
  }
  // A day to spare: the table may be from another part of the world.
  return enough(now + DAY) ? { at: now + DAY, today: true } : null;
}

/** Above it a table is looked at in parts first; each and the last of them. */
const WHOLE_BYTES = 1 << 23, PARTS = 12, PART_BYTES = 1 << 18, LAST_BYTES = 1 << 20;

/** The rows' cases, steps and times, read out of the pieces of a table; `dated` once they are all there. */
function rowReader(delimiter: string, columns: OrderColumns) {
  const cases: number[] = [], steps: number[] = [], texts: string[] = [], ids = new Map<string, number>(), names: string[] = [];
  const numbered = (known: Map<string, number>, name: string, list?: string[]) => { let at = known.get(name); if (at === undefined) { known.set(name, at = known.size); list?.push(name); } return at; };
  const stepIds = new Map<string, number>();
  return {
    read(text: string) {
      const header = csvHeaderNames(csvHeaderLine(text), delimiter), places = [columns.id, columns.step, columns.time].map((name) => header.indexOf(name)), asked = [...new Set(places)].sort((a, b) => a - b);
      if (asked[0] < 0) return false;
      const [id, step, time] = places.map((place) => asked.indexOf(place)), rows = new CellRows(text, delimiter, asked);
      rows.next();
      while (rows.next()) { cases.push(numbered(ids, (rows.cell(id) ?? "").trim())); steps.push(numbered(stepIds, (rows.cell(step) ?? "").trim(), names)); texts.push((rows.cell(time) ?? "").trim()); }
      return true;
    },
    /** Round QS: in short steps: the times of 933,714 rows read at once stopped the page for 0.8 s while the log opened. */
    *dated(): Slices<DatedRows & { dayFirst: boolean }> {
      const dayFirst = dayFirstColumn(texts.slice(0, 5000)), timeOf = eachOnce((text) => parseStartTime(text, dayFirst)), times: number[] = [];
      yield* inChunks(texts.length, (from, to) => { for (let row = from; row < to; row++) times.push(timeOf(texts[row])); });
      return { cases, steps, names, dayFirst, times };
    },
  };
}

/** Whether a large table may have rows ahead, by a few stretches of it: a few of its steps come later than all the others. */
async function mayLieAhead(file: File, delimiter: string, columns: OrderColumns, now: number): Promise<boolean> {
  const header = csvHeaderLine(await file.slice(0, 1 << 16).text()), reader = rowReader(delimiter, columns), size = file.size;
  for (let part = 0; part <= PARTS; part++) {
    const from = part === PARTS ? Math.max(0, size - LAST_BYTES) : Math.floor(size * part / PARTS), text = await file.slice(from, part === PARTS ? size : from + PART_BYTES).text(), begun = text.indexOf("\n") + 1;
    if (!reader.read(`${header}\n${text.slice(begun, part === PARTS ? undefined : Math.max(begun, completeRecordsEnd(text)))}`)) return false;
  }
  const { steps, times, names } = await inSlices(reader.dated()), last = new Float64Array(names.length).fill(-Infinity);
  let later = false;
  times.forEach((time, row) => { if (time < now + YEARS_AHEAD && time > last[steps[row]]) last[steps[row]] = time; if (time > now + DAY && time < now + YEARS_AHEAD) later = true; });
  const ending = ascending([...last].filter((time) => time > -Infinity)).reverse();
  return later || ending.some((time, place) => place >= 1 && place <= MOST_STEPS && ending.length - place >= FEWEST_OTHERS && ending[place - 1] > time + DAY && times.filter((own) => own > time && own < now + YEARS_AHEAD).length >= 3);
}

const dayText = (time: number) => { const day = new Date(time); return `${day.getUTCDate()} ${day.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${day.getUTCFullYear()}`; };
const quoted = (names: readonly string[]) => names.length > 1 ? `${names.slice(0, -1).map((name) => `“${name}”`).join(", ")} and “${names.at(-1)}”` : `“${names[0]}”`;

/** What is said of the rows left out, `alone` of whose cases have no other row. */
export function rowsAheadText(count: number, steps: readonly string[], stop: LogStop, alone: number): string {
  const rows = `${count.toLocaleString("en-US")} ${count === 1 ? "row" : "rows"}`, which = steps.length <= 3 ? ` of ${quoted(steps)}` : "";
  return `${rows}${which} ${count === 1 ? "lies" : "lie"} ${stop.today ? "after today" : `after ${dayText(stop.at)}, when everything else in the table ends`}: still to come, not done. ${count === 1 ? "It is" : "They are"} left out, so their cases count as still running.${alone ? ` ${alone.toLocaleString("en-US")} ${alone === 1 ? "case has" : "cases have"} nothing else and ${alone === 1 ? "is" : "are"} left out with them.` : ""}`;
}

/** The table without the rows that are still to come, `apart` the file as picked; null where it has none. */
export async function fileWithoutRowsAhead(file: File, delimiter: string, columns: OrderColumns, apart: File, joined = false, now = Date.now()): Promise<File | null> {
  if (file.size > WHOLE_BYTES && !await mayLieAhead(file, delimiter, columns, now)) return null;
  const reader = rowReader(delimiter, columns);
  let read = true;
  await forEachPieceOf(file, (text) => read = reader.read(text));
  if (!read) return null;
  const rows = await inSlices(reader.dated());
  await nextTurn();
  const stop = rowsAhead(rows, now, joined);
  if (!stop) return null;
  const ahead = (row: number) => rows.times[row] > stop.at && rows.times[row] < now + YEARS_AHEAD, kept = new Set<number>(), gone = new Set<number>(), counts = new Map<number, number>();
  rows.times.forEach((_, row) => { if (ahead(row)) { gone.add(rows.cases[row]); counts.set(rows.steps[row], (counts.get(rows.steps[row]) ?? 0) + 1); } else kept.add(rows.cases[row]); });
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const records = new CellRows(text, delimiter, [0]);
    records.next(); records.keep();
    while (records.next()) if (!ahead(row++)) records.keep();
    return records.written();
  });
  const often = [...counts].sort((a, b) => b[1] - a[1]);
  keepStepsTogether(written, { apart, text: rowsAheadText(often.reduce((sum, [, count]) => sum + count, 0), often.map(([step]) => rows.names[step]), stop, [...gone].filter((id) => !kept.has(id)).length), back: "Read them as steps" });
  return written;
}
