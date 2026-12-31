// Round SC: that a value's cases end otherwise only as they wait longer.
//
// Of 120 towns eight take six weeks to permit a trench, the others nine days, and who waits two months for a connection cancels it. "25% of the cases
// with Town “Marktdorf” end with “Order cancelled”, 7% of the others" stood among the first lines, and that a long wait leads there among the last: two
// findings, and nothing to say that the town's customers are like any others. So each value is held against the others among the cases that waited so long, and
// among those that did not (as late-reasons.ts does with hours and days). Where hardly anything is left of what sets it apart, its line says so.
import { kindColumns, NO_VALUE } from "./case-columns";
import { RUNNING } from "./case-target";
import type { LateOutcome } from "./late-outcomes";
import { columnSlices } from "./few-of-many";
import { FEWEST } from "./log-parts";
import type { OutcomeStandOut } from "./outcomes";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";

/** Of the `cases` with the value `late` waited longer than `wait.cut`, of the `others` `othersLate`. */
export interface WaitBehind { wait: Omit<LateOutcome, "ids">; cases: number; late: number; others: number; othersLate: number }
/** By the value ("Town “Marktdorf”") and the step, as `behindKey` writes them. */
export type WaitsBehind = ReadonlyMap<string, WaitBehind>;
export const behindKey = (label: string, step: number): string => `${label}\u0000${step}`;

/** What may be left of the difference among cases that waited as long; how far apart they must be to be asked about; and how many more of the value's cases must have waited so long. */
const LEFT = 0.4, APART = 0.05, MORE_LATE = 0.1;
const MOST_COLUMNS = 20;
/** Those in time are held against each other in so many parts by how long they waited, and the late ones: a town's take 70 days where the others late take 50. */
const SOON = 2, LATE = 4, BANDS = SOON + LATE;

/** `told`: the values told of, whose columns may have more values than those the table holds. */
export function* waitsBehindSlices({ table, running }: Pick<LogCases, "table" | "running">, found: readonly LateOutcome[], measure: Measure, traces: readonly Trace[] = [], told: readonly Pick<OutcomeStandOut, "key" | "level" | "label">[] = []): Slices<WaitsBehind> {
  const { offsets, steps, ends, starts, ids } = table, behind = new Map<string, WaitBehind>(), size = ids.length;
  if (!found.some(({ value }) => !value)) return behind;
  const columns: { label: string; values: readonly string[]; of: ArrayLike<number>; none: number }[] = kindColumns(table.columns, table.people?.names ?? []).slice(0, MOST_COLUMNS).map(({ label, values, of }) => ({ label, values, of, none: NO_VALUE }));
  for (const { key, level, label } of told) {
    const name = label.slice(0, label.lastIndexOf(" “"));
    if (columns.length < 2 * MOST_COLUMNS && traces.length === size && !columns.some((column) => column.label === name)) columns.push({ label: name, ...(yield* columnSlices(traces, { key, level })), none: -1 });
  }
  for (const { ids: _, ...wait } of found) {
    if (wait.value) continue;
    // Of each case twice its band by how long it waited, and one more where it goes on to the step.
    const cellOf = new Int8Array(size).fill(-1), waits = new Float64Array(size).fill(NaN), { from, to, then, twin, cut } = wait;
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
      if (running[index] === RUNNING) continue;
      let since = from === null ? ends[offsets[index]] : NaN, waited = NaN, does = 0;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at], begun = starts && starts[at] <= ends[at];
        if (step === to && Number.isNaN(waited)) waited = wait.itself ? begun ? measure(starts[at], ends[at]) : NaN : measure(since, begun ? starts[at] : ends[at]);
        if (step === from && Number.isNaN(since)) since = ends[at];
        if (step === then) does = 1;
      }
      if (!Number.isNaN(waited)) { waits[index] = waited; cellOf[index] = does; }
    } });
    const sorted = ascending(waits.filter((waited) => !Number.isNaN(waited))), side = (late: boolean) => { const own = sorted.filter((waited) => waited > cut.seconds === late), parts = late ? LATE : SOON; return Array.from({ length: parts - 1 }, (_, at) => own[Math.floor((at + 1) * own.length / parts)] ?? Infinity); };
    const [soonAt, lateAt] = [side(false), side(true)];
    yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (cellOf[index] >= 0) { const late = waits[index] > cut.seconds; cellOf[index] += 2 * ((late ? SOON : 0) + (late ? lateAt : soonAt).filter((from) => waits[index] >= from).length); } });
    for (const { label, values, of, none } of columns) {
      const tally = new Int32Array(2 * BANDS * values.length), all = new Array<number>(2 * BANDS).fill(0);
      yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) if (cellOf[index] >= 0 && of[index] !== none) { tally[2 * BANDS * of[index] + cellOf[index]]++; all[cellOf[index]]++; } });
      for (const [value, name] of values.entries()) {
        const own = tally.subarray(2 * BANDS * value, 2 * BANDS * (value + 1)), rest = all.map((count, cell) => count - own[cell]), told = onlyWaits(own, rest);
        if (told) for (const step of [then, twin]) if (step !== undefined && !behind.has(behindKey(`${label} “${name}”`, step))) behind.set(behindKey(`${label} “${name}”`, step), { wait, ...told });
      }
    }
  }
  return behind;
}

const isLate = (cell: number) => cell >= 2 * SOON, goesOn = (cell: number) => cell % 2 === 1;
/** Whether a value's cases go on to the step more often than the rest only as more of them waited so long. */
function onlyWaits(own: ArrayLike<number>, rest: ArrayLike<number>): Omit<WaitBehind, "wait"> | null {
  const count = (counts: ArrayLike<number>, wanted: (cell: number) => boolean) => { let sum = 0; for (let cell = 0; cell < 2 * BANDS; cell++) if (wanted(cell)) sum += counts[cell]; return sum; };
  const every = () => true, late = count(own, isLate), othersLate = count(rest, isLate), cases = count(own, every), others = count(rest, every);
  if (cases < FEWEST || others < FEWEST || !(late / cases - othersLate / others >= MORE_LATE)) return null;
  const apart = count(own, goesOn) / cases - count(rest, goesOn) / others;
  if (apart < APART) return null;
  // Among those that waited about as long, each such part counted by how many of either side there are.
  let sum = 0, weight = 0;
  for (let side = 0; side < 2 * BANDS; side += 2) {
    const mine = own[side] + own[side + 1], theirs = rest[side] + rest[side + 1];
    if (!mine || !theirs) continue;
    const counts = mine * theirs / (mine + theirs);
    sum += counts * (own[side + 1] / mine - rest[side + 1] / theirs); weight += counts;
  }
  return weight > 0 && sum / weight <= LEFT * apart ? { cases, late, others, othersLate } : null;
}

const quoted = (step: number, names: readonly string[]) => `“${names[step] ?? "?"}”`;
/** How each such text begins: what is told with it is not told again by itself. */
export const BY_WAITS = " That goes by how long they wait: ";
/** " That goes by how long they wait: 82% come to “Trench dug” more than 45 days after their start, 17% of the others. Of all cases as late 25% go on to “Order cancelled”, otherwise 5%." */
export function waitBehindWords(behind: WaitsBehind | undefined, label: string, step: number | null, names: readonly string[], /** Whether what comes of such a wait was said just before. */ again = false): string {
  const found = step === null ? undefined : behind?.get(behindKey(label, step));
  if (!found) return "";
  const { wait: { from, to, itself, cut, late, soon }, ...own } = found, others = own.othersLate ? shareText(own.othersLate, own.others) : "none";
  return `${BY_WAITS}${itself ? `with ${shareText(own.late, own.cases)} of them ${quoted(to, names)} takes more than ${cut.words}` : `${shareText(own.late, own.cases)} of them come to ${quoted(to, names)} more than ${cut.words} after ${from === null ? "their start" : quoted(from, names)}`}, ${others} of the others.${again ? "" : ` Of all cases as late ${shareText(late.held, late.cases)} go on to ${quoted(step!, names)}, otherwise ${soon.held ? shareText(soon.held, soon.cases) : "none"}.`}`;
}
