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

/** `step`: the one that most cases have several times in a row; `cases`: how many have any; `paths`: the paths left if each run counts once; `most`: how many cases take the most common of those. */
export interface RepeatedPaths { step: number; cases: number; paths: number; most: number; }

/** Paths below which nobody loses the overview; the part of the cases that must repeat a step; the part of the paths that may be left. */
const PATHS = 10, REPEATING = 0.1, LEFT = 0.5;
/** Round LM-C215: and the part of those left where a step in a row counts once, that may be left where rounds do, too. */
const MORE_THAN_RUNS = 0.8;

/** Null where the paths would hardly be fewer. */
export function repeatedPaths(variants: readonly { activities: readonly number[]; count: number }[]): RepeatedPaths | null {
  if (variants.length < PATHS) return null;
  const left = new Map<string, number>(), withRun = new Map<number, number>();
  let cases = 0, all = 0;
  for (const { activities, count } of variants) {
    const runs = stepRuns(activities.length, (one, other) => activities[one] === activities[other]);
    const repeated = new Set(runs.filter(({ times }) => times > 1).map(({ at }) => activities[at]));
    for (const step of repeated) withRun.set(step, (withRun.get(step) ?? 0) + count);
    if (repeated.size) cases += count;
    all += count;
    const path = runs.map(({ at }) => activities[at]).join();
    left.set(path, (left.get(path) ?? 0) + count);
    if (left.size > LEFT * variants.length) return null;
  }
  if (cases < REPEATING * all) return null;
  const [step] = [...withRun].reduce((most, item) => item[1] > most[1] ? item : most);
  return { step, cases, paths: left.size, most: [...left.values()].reduce((most, count) => Math.max(most, count), 0) };
}

/** Round LM-C215: the paths that are one if every run and every round of steps counts once: `members` are their places among the variants. */
export interface PathGroup { activities: readonly number[]; count: number; members: readonly number[]; }
/** `cases`: how many go round, or do a step several times in a row; `groups`: with the most cases first. */
export interface OncePaths { cases: number; groups: readonly PathGroup[]; }

/** Steps of all paths together above which they are not put together: a page should not wait for it. */
const STEPS_READ = 3_000_000;

/**
 * Round LM-C215: a path with each run and each round of steps once: a quote revised five times goes the way of one revised once.
 * What is left may go round again ("Saved → Saved → Shown → Saved → Shown" has a run within its round), so it is read until nothing does.
 */
export function pathOnce(activities: readonly number[]): readonly number[] {
  for (let path = activities;;) {
    const same = (one: number, other: number) => path[one] === path[other];
    const once = stepRounds(stepRuns(path.length, same).map(({ at }) => ({ at, times: 1 })), same).flatMap(({ runs }) => runs.map(({ at }) => path[at]));
    if (once.length === path.length) return path;
    path = once;
  }
}

const read = new WeakMap<object, OncePaths | null>();
/** Null where hardly any case goes round, or the paths would hardly be fewer than if a step in a row counts once alone. */
export function pathsOnce(variants: readonly { activities: readonly number[]; count: number }[]): OncePaths | null {
  let found = read.get(variants);
  if (found === undefined) read.set(variants, found = putTogether(variants));
  return found;
}
function putTogether(variants: readonly { activities: readonly number[]; count: number }[]): OncePaths | null {
  if (variants.length < PATHS || variants.reduce((sum, { activities }) => sum + activities.length, 0) > STEPS_READ) return null;
  const groups = new Map<string, { activities: readonly number[]; count: number; members: number[] }>(), inRow = new Set<string>();
  let cases = 0, all = 0;
  variants.forEach(({ activities, count }, place) => {
    const once = pathOnce(activities), key = once.join(), group = groups.get(key);
    if (once.length < activities.length) cases += count;
    all += count;
    inRow.add(stepRuns(activities.length, (one, other) => activities[one] === activities[other]).map(({ at }) => activities[at]).join());
    if (group) { group.count += count; group.members.push(place); } else groups.set(key, { activities: once, count, members: [place] });
  });
  if (cases < REPEATING * all || groups.size > LEFT * variants.length || groups.size > MORE_THAN_RUNS * inRow.size) return null;
  return { cases, groups: [...groups.values()].sort((a, b) => b.count - a.count || a.members[0] - b.members[0]) };
}

/** Round LM-C215: how many of the paths, those with the most cases first, hold `share` of all cases. */
export function groupsCovering({ groups }: OncePaths, share: number): number {
  const all = groups.reduce((sum, { count }) => sum + count, 0);
  let held = 0;
  return groups.findIndex(({ count }) => (held += count) >= share * all - 1e-9) + 1;
}
