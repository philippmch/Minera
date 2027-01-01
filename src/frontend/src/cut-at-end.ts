// Round LM-C308: what looks like a change at the end of a list that holds only cases that are over.
//
// An export of the appointments that took place has of those booked in its last weeks only the ones booked for soon: "Since the week of 30 May cases with
// SMS received “0” make up 88% of all, 68% before", as nobody is sent a message about an appointment of the next day, and a health centre whose
// patients wait four weeks had ever fewer of them. Nothing had changed. A log that also has the cases still open leaves such weeks out by
// itself; here each case started since then is held against the ones before that were over within the time it had: where these did it as often,
// it is the end of the list, and no news. (late-starts.ts does the same where the user sets two groups of cases beside each other.)
import type { CaseGroup } from "./case-groups";
import { RUNNING } from "./case-target";
import type { CasePeriods } from "./log-parts";
import type { LogCases } from "./over-time";
import { deedSlices, type ShareChange } from "./share-changes";
import { ascending, inOrder } from "./sorted";
import { inChunks, type Slices } from "./slices";
import type { ValueChange } from "./value-changes";

/** A list of cases that are over has less than this part of the running ones to be expected of those that started late. */
const STILL_RUN = 0.25;
/** Of the cases since a change, the part that must be expected to be missing for it to be asked, and what must be left of the change. */
const MISSING = 0.02, LEFT_OF_IT = 0.5;
/** The lengths of time told apart. */
const LENGTHS = 200;

/** Without the changes that only follow from the list's end. */
export const notCutAtEndSlices = (changes: readonly ShareChange[], cases: Pick<LogCases, "table" | "running" | "end">, when: CasePeriods): Slices<ShareChange[]> =>
  stillSoSlices(changes, ({ deed }) => deed.kind === "target" ? null : deedSlices(deed, cases.table), cases, when);

/** Round LM-C355: what a case is worth as well: the grain of private customers is paid the day it is weighed, and "since the week of 21 Jul the weight is 83% lower" was told of the loads paid in July. `ranks`: each case's rank by the number, NaN without one. */
export const amountsNotCutAtEndSlices = (changes: readonly ValueChange[], ranks: (change: ValueChange) => Slices<Float64Array>, cases: Pick<LogCases, "table" | "running" | "end">, when: CasePeriods): Slices<ValueChange[]> =>
  stillSoSlices(changes, function* (change) {
    const own = yield* ranks(change), sides: [number[], number[]] = [[], []];
    for (let index = 0; index < own.length; index++) if (when.of[index] >= 0 && !Number.isNaN(own[index]) && change.periods[when.of[index]]?.usable && (!change.group || change.group.holds(index))) sides[when.of[index] >= change.at ? 1 : 0].push(own[index]);
    // How many lie above what is halfway between the typical case before and since.
    const [before, since] = sides.map((side) => ascending(side)[side.length >> 1]), between = (before + since) / 2;
    return own.map((rank) => Number.isNaN(rank) ? NaN : Number(rank > between));
  }, cases, when);

/** `does`: 1 for each case the change is told of, 0 for the others, NaN for those not counted; null: the change stays. */
function* stillSoSlices<Change extends { at: number; group: CaseGroup | null; periods: readonly { usable: boolean }[] }>(changes: readonly Change[], does: (change: Change) => Slices<ArrayLike<number>> | null, { table, running, end }: Pick<LogCases, "table" | "running" | "end">, when: CasePeriods): Slices<Change[]> {
  const { offsets, ends, ids } = table, size = ids.length, { of, seconds } = when;
  if (!changes.some((change) => does(change)) || !Number.isFinite(end)) return [...changes];
  const took = inOrder(Float64Array.from({ length: size }, (_, index) => of[index] >= 0 && running[index] !== RUNNING ? seconds[index] : NaN).filter((value) => !Number.isNaN(value)));
  yield;
  if (!took.length || !(took[took.length - 1] > 0)) return [...changes];
  // Ends of the lengths of time told apart: as many cases are over within each more.
  const edges = Float64Array.from({ length: LENGTHS }, (_, at) => took[Math.min(took.length - 1, Math.ceil((at + 1) * took.length / LENGTHS) - 1)]);
  const lengthOf = (value: number) => { let low = 0, high = LENGTHS; while (low < high) { const middle = low + high >> 1; if (edges[middle] < value) low = middle + 1; else high = middle; } return low; };
  // How long each case has had: those of the last weeks that are not there are the ones that needed longer.
  const had = new Int16Array(size).fill(-1);
  let still = 0, due = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (of[index] < 0) continue;
    let first = Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (ends[at] < first) first = ends[at];
    if (first === Infinity) continue;
    const own = lengthOf((end! - first) / 1000 + 1e-6);
    // The last length that is wholly within the time the case had.
    had[index] = Math.min(LENGTHS - 1, own < LENGTHS ? own - 1 : own); if (had[index] < 0) had[index] = 0;
    due += 1 - (had[index] + 1) / LENGTHS;
    if (running[index] === RUNNING) still++;
  } });
  if (still >= STILL_RUN * due) return [...changes];
  const kept: Change[] = [];
  for (const change of changes) {
    const told = does(change);
    if (!told) { kept.push(change); continue; }
    const own = yield* told, members = change.group, all = new Float64Array(LENGTHS), held = new Float64Array(LENGTHS), since: number[] = [];
    let before = 0, beforeHeld = 0, after = 0, afterHeld = 0, missing = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const period = of[index];
      if (period < 0 || had[index] < 0 || Number.isNaN(seconds[index]) || !change.periods[period]?.usable || Number.isNaN(own[index]) || members && !members.holds(index)) continue;
      if (period >= change.at) { after++; afterHeld += own[index]; missing += 1 - (had[index] + 1) / LENGTHS; since.push(had[index]); }
      else { const length = Math.min(LENGTHS - 1, lengthOf(seconds[index])); before++; beforeHeld += own[index]; all[length]++; held[length] += own[index]; }
    } });
    if (!before || !after || missing < MISSING * after) { kept.push(change); continue; }
    for (let at = 1; at < LENGTHS; at++) { all[at] += all[at - 1]; held[at] += held[at - 1]; }
    let expected = 0, counted = 0;
    for (const time of since) if (all[time]) { expected += held[time] / all[time]; counted++; }
    const share = afterHeld / after, gap = share - beforeHeld / before, left = counted ? share - expected / counted : gap;
    if (Math.sign(left) === Math.sign(gap) && Math.abs(left) >= LEFT_OF_IT * Math.abs(gap)) kept.push(change);
  }
  return kept;
}
