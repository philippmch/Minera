// Round LM-C213: a step that comes several times in a row.
//
// An article is saved, saved and saved again, a ticket gets one comment after the other. 1,800 articles went 236 ways only
// because each was saved another number of times, and the most common of them read "Saved → Saved → Saved → Saved".

/** `at`: where the run begins; `times`: how many steps it has. */
export interface StepRun { at: number; times: number; }

/** The steps 0 to `count` - 1 as runs of the same one, in order. */
export function stepRuns(count: number, same: (one: number, other: number) => boolean): StepRun[] {
  const runs: StepRun[] = [];
  for (let at = 0; at < count; at++) {
    if (at && same(at - 1, at)) runs[runs.length - 1].times++;
    else runs.push({ at, times: 1 });
  }
  return runs;
}

/** `step`: the one that most cases have several times in a row; `cases`: how many have any; `paths`: the paths left if each run counts once. */
export interface RepeatedPaths { step: number; cases: number; paths: number; }

/** Paths below which nobody loses the overview; the part of the cases that must repeat a step; the part of the paths that may be left. */
const PATHS = 10, REPEATING = 0.1, LEFT = 0.5;

/** Null where the paths would hardly be fewer. */
export function repeatedPaths(variants: readonly { activities: readonly number[]; count: number }[]): RepeatedPaths | null {
  if (variants.length < PATHS) return null;
  const left = new Set<string>(), withRun = new Map<number, number>();
  let cases = 0, all = 0;
  for (const { activities, count } of variants) {
    const runs = stepRuns(activities.length, (one, other) => activities[one] === activities[other]);
    const repeated = new Set(runs.filter(({ times }) => times > 1).map(({ at }) => activities[at]));
    for (const step of repeated) withRun.set(step, (withRun.get(step) ?? 0) + count);
    if (repeated.size) cases += count;
    all += count;
    left.add(runs.map(({ at }) => activities[at]).join());
    if (left.size > LEFT * variants.length) return null;
  }
  if (cases < REPEATING * all) return null;
  const [step] = [...withRun].reduce((most, item) => item[1] > most[1] ? item : most);
  return { step, cases, paths: left.size };
}
