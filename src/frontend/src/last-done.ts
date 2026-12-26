// Round LM-C213: a step that stops coming before the log ends.
//
// "Since Thu 22 Jan 13% of the cases go through “Archive Repair”, 99% before" read as a change of the process. The last one
// was archived a day and a half before the log ends, and a hundred repairs since then wait for it: the step was given up,
// or the export has it up to there only. Which of the two it is, whoever reads it knows; that it is so was said nowhere.
import { dayWords } from "./case-groups";
import type { FlatCases } from "./flat-cases";
import { clockText, wallToInstant, type LogClock } from "./log-clock";
import type { ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";

export interface LastDone { /** "22 Jan 2026, 20:13". */ when: string; /** Seconds from then to the end of the log. */ before: number; }

/** How many times it would have come since then as often as it came before, and how many other steps must have. */
const EXPECTED = 15, OTHERS = 30;
/** The part of the time since the change that must lie after it: a step taken less often for ten years did not change as the last weeks are without it. */
const MOST_SINCE = 0.5;
const HOUR = 3_600_000;

/** The change of a step fewer cases go through, with the time the step was last done where it stopped coming. */
export function* lastDoneSlices(change: ShareChange, { steps, ends }: Pick<FlatCases, "steps" | "ends">, clock: LogClock): Slices<ShareChange> {
  const { deed, group, cases, held } = change;
  if (deed.kind !== "through" || group || change.instead || change.limit || held[1] / cases[1] >= held[0] / cases[0]) return change;
  let first = Infinity, last = -Infinity, times = 0, end = -Infinity;
  yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) {
    const time = ends[at];
    if (Number.isNaN(time)) continue;
    if (time > end) end = time;
    if (steps[at] !== deed.step) continue;
    times++;
    if (time < first) first = time;
    if (time > last) last = time;
  } });
  if (!(last > first) || times / (last - first) * (end - last) < EXPECTED) return change;
  if (end - last < MOST_SINCE * (end - wallToInstant(clock, Date.parse(`${change.from.slice(0, 10)}T00:00:00Z`)))) return change;
  let since = 0;
  yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (ends[at] > last) since++; });
  if (since < OTHERS) return change;
  const text = clockText(clock, last), hour = text.slice(11, 16);
  return { ...change, lastDone: { when: dayWords(end - last < 72 * HOUR && hour !== "00:00" ? `${text.slice(0, 10)}T${hour}` : text.slice(0, 10)), before: (end - last) / 1000 } };
}
