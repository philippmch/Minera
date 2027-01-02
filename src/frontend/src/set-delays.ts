// Round SZ: a step that comes a set number of days after another one, and since when it is another number.
//
// A port lets a container stand for seven days and then charges for it; since April for five. "Since Apr 2026 19% of the cases go through “Storage fee charged”, 6% before" left everybody to ask why the boxes stand there for so
// long, and they are fetched as soon as ever. Reminders, escalations and fees are sent by a clock: nearly every one comes on the same day after another step. Where that day is another one since then, it says why there are more.
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import type { CasePeriods } from "./log-parts";
import type { ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";

/** So many days after `from` the step comes, before and since. */
export interface SetDelay { from: number; days: readonly [number, number] }

const DAY = 86_400_000, LONGEST = 400;
/** The cases with the step on each side at least; the part of them that must have been through the other step; and the part that come on that very day. */
const FEWEST = 30, ALWAYS = 0.95, ON_THE_DAY = 0.9;

/** The changes, with the days a step that is taken more or less often comes after another one, where these changed with it. */
export function* withSetDelaysSlices(changes: readonly ShareChange[], { offsets, steps, ends, names }: FlatCases, { of }: CasePeriods, clock: LogClock): Slices<ShareChange[]> {
  const width = names.length, dayOf = (time: number) => Math.floor((time + 60_000 * clockOffset(clock, time)) / DAY), out: ShareChange[] = [];
  for (const change of changes) {
    const { deed, group, at, periods, reached } = change;
    if (deed.kind !== "through" || change.limit || reached !== undefined) { out.push(change); continue; }
    const to = deed.step, cases = [0, 0], held = [new Int32Array(width), new Int32Array(width)], days = [0, 1].map(() => names.map((): Int32Array | null => null)), seen = new Int32Array(width).fill(-1);
    yield* inChunks(offsets.length - 1, (low, high) => { for (let index = low; index < high; index++) {
      const period = of[index];
      if (period < 0 || !periods[period]?.usable || group && !group.holds(index)) continue;
      let place = offsets[index];
      while (place < offsets[index + 1] && steps[place] !== to) place++;
      if (place === offsets[index + 1] || Number.isNaN(ends[place])) continue;
      const side = Number(period >= at), day = dayOf(ends[place]);
      cases[side]++;
      for (let before = offsets[index]; before < place; before++) {
        const from = steps[before];
        if (seen[from] === index || Number.isNaN(ends[before])) continue;
        seen[from] = index; held[side][from]++;
        (days[side][from] ??= new Int32Array(LONGEST + 1))[Math.min(LONGEST, day - dayOf(ends[before]))]++;
      }
    } });
    let best: (SetDelay & { on: number }) | null = null;
    if (Math.min(...cases) >= FEWEST) for (let from = 0; from < width; from++) {
      const sides = [0, 1].map((side) => {
        const counts = days[side][from];
        if (!counts || held[side][from] < ALWAYS * cases[side]) return null;
        const day = counts.reduce((most, count, day) => count > counts[most] ? day : most, 0);
        return day < LONGEST && counts[day] >= ON_THE_DAY * held[side][from] ? { day, on: counts[day] / held[side][from] } : null;
      });
      const [then, now] = sides;
      if (!then || !now || then.day === now.day) continue;
      const on = Math.min(then.on, now.on);
      // Of several the one it keeps to most closely, and of those the last one before it.
      if (!best || on > best.on || on === best.on && now.day < best.days[1]) best = { from, days: [then.day, now.day], on };
    }
    out.push(best ? { ...change, delay: { from: best.from, days: best.days } } : change);
  }
  return out;
}
