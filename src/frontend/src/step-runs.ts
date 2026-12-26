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

/** Round LM-C214: runs that come again and again together: `runs[from]` to `runs[to - 1]`, `times` times one after the other. */
export interface StepRound { runs: readonly StepRun[]; times: number; }

/** The most runs that make up one round. */
const LONGEST_ROUND = 6;
/**
 * Round LM-C214: the runs of a path, those that go round together as one. A design went "Proof uploaded → Comments sent → Proof
 * uploaded → Comments sent → …" five times over, of which a line had room for the first two and the last. Of what may go round
 * from a step on, what takes up the most of the path does, and the shorter round where two take up as much.
 */
export function stepRounds(runs: readonly StepRun[], same: (one: number, other: number) => boolean): StepRound[] {
  const rounds: StepRound[] = [], alike = (one: StepRun, other: StepRun | undefined) => other !== undefined && one.times === other.times && same(one.at, other.at);
  for (let from = 0; from < runs.length;) {
    let length = 1, times = 1;
    for (let own = 2; own <= LONGEST_ROUND && from + 2 * own <= runs.length; own++) {
      let more = 0;
      while (alike(runs[from + more], runs[from + more + own])) more++;
      const again = Math.floor(more / own) + 1;
      if (again > 1 && again * own > length * times) { length = own; times = again; }
    }
    rounds.push({ runs: runs.slice(from, from + length), times });
    from += length * times;
  }
  return rounds;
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
