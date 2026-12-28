// Round LM-C256: a time of the week that is only a longer wait.
//
// Containers cleared more than five days after they were discharged pay demurrage: 67% of them, under 1% of the others. The log said
// that, and below it "20% of the cases with “Vessel arrived” on a Tuesday go through “Demurrage charged”, 9% of the others", and "29% of
// the cases with “Discharged” on a Wednesday between 1:00 and 7:00". Those are the containers whose clearing falls behind the weekend:
// among the ones cleared late a Tuesday's pay it no more often than the others, and among the ones cleared in time neither. So what a
// step comes to by a day or an hour is held against the wait that leads there, and is left out where nothing of it is left.
import type { CombinedCause } from "./combined-causes";
import { FEWEST } from "./log-parts";
import type { LateOutcome } from "./late-outcomes";
import { RUNNING } from "./case-target";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { Measure } from "./timing-overview";
import type { WeekFinding } from "./week-times";

/** What may be left of the difference among cases that waited as long. */
const LEFT = 0.35;

type Cases = Pick<LogCases, "table" | "running"> & { measure: Measure };
/** Some of the cases (their places), that go through a step more often than the others; `after`: of those that come to this one first. */
interface Seen { ids: ArrayLike<number>; step: number; twin?: number; after?: number; }

const sameStep = (late: LateOutcome, { step, twin }: Pick<Seen, "step" | "twin">) => late.value === undefined && [late.then, late.twin].some((then) => then !== undefined && (then === step || then === twin));

/** Whether the cases seen differ from the others only as more, or fewer, of them waited so long. */
function* onlyWaited({ table: { offsets, steps, ends, starts, ids }, running, measure }: Cases, { ids: own, step, after }: Seen, late: LateOutcome): Slices<boolean> {
  const inside = new Uint8Array(ids.length), cases = [0, 0, 0, 0], held = [0, 0, 0, 0];
  for (let at = 0; at < own.length; at++) inside[own[at]] = 1;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING) continue;
    // Round by any step in between: what is due after five days does not ask whether the container was weighed meanwhile.
    let came = after === undefined, since = late.from === null ? ends[offsets[index]] : NaN, waited = NaN, does = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (steps[at] === after) came = true;
      if (steps[at] === late.to && Number.isNaN(waited)) waited = late.itself ? starts && starts[at] <= ends[at] ? measure(starts[at], ends[at]) : NaN : measure(since, starts && starts[at] <= ends[at] ? starts[at] : ends[at]);
      if (steps[at] === late.from && Number.isNaN(since)) since = ends[at];
      if (came && steps[at] === step) does = true;
    }
    if (!came || Number.isNaN(waited)) continue;
    const cell = 2 * Number(waited > late.cut.seconds) + inside[index];
    cases[cell]++;
    if (does) held[cell]++;
  } });
  const [others, theirs] = [cases[0] + cases[2], cases[1] + cases[3]];
  if (theirs < FEWEST || others < FEWEST) return false;
  const apart = (held[1] + held[3]) / theirs - (held[0] + held[2]) / others;
  // Among those that waited, and among those that did not, each counted by how many of either side there are.
  let sum = 0, weight = 0;
  for (const side of [0, 2]) {
    const [rest, mine] = [cases[side], cases[side + 1]];
    if (!rest || !mine) continue;
    const counts = rest * mine / (rest + mine);
    sum += counts * (held[side + 1] / mine - held[side] / rest); weight += counts;
  }
  return apart !== 0 && weight > 0 && sum / weight * Math.sign(apart) <= LEFT * Math.abs(apart);
}

function* without<T>(items: readonly T[], seen: (item: T) => Seen | null, late: readonly LateOutcome[], cases: Cases): Slices<T[]> {
  const out: T[] = [];
  for (const item of items) {
    const of = seen(item);
    let told = false;
    if (of) for (const wait of late) if (sameStep(wait, of) && (yield* onlyWaited(cases, of, wait))) { told = true; break; }
    if (!told) out.push(item);
  }
  return out;
}

const ofWeek = (item: WeekFinding): Seen | null => item.kind === "step" && item.step !== item.at && !item.next && item.instead === undefined ? { ids: item.ids, step: item.step, twin: item.twin, after: item.at } : null;
/** Only of days and hours: that it is one customer's, or one colleague's, says something of the wait too. */
const ofCauses = ({ causes, comes, ids }: CombinedCause): Seen | null => comes && !comes.again && causes.every(({ kind }) => kind === "when" || kind === "day") ? { ids, step: comes.step, twin: comes.twin, after: comes.after } : null;

/** Whether any of them may be only a wait: else nobody need ask which waits lead where. */
export const mayBeWaits = (items: readonly CombinedCause[]): boolean => items.some((item) => ofCauses(item) !== null);

/** The findings by a day or an hour without those that are only a longer wait. */
export const weekWithoutWaits = (items: readonly WeekFinding[], late: readonly LateOutcome[], cases: Cases): Slices<WeekFinding[]> => without(items, ofWeek, late, cases);
export const causesWithoutWaits = (items: readonly CombinedCause[], late: readonly LateOutcome[], cases: Cases): Slices<CombinedCause[]> => without(items, ofCauses, late, cases);
