// Round LM-C138: where the cases go on from a step, when that is not as it was.
//
// Three in five of the engineers who are sent an offer decline it since October, one in six did before. Of all the
// applications that came in it is 4% instead of 1%, as most of them are turned down long before there is an offer: far
// too little to be told of what the cases go through (share-changes.ts). So of each step that only some of the cases
// come to, it is asked what those that do come there go on to, in all cases and in every part of them.
import { RUNNING } from "./case-target";
import { changePoint } from "./group-overview";
import { UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import type { LogCases } from "./over-time";
import { changesOf, wide, type CaseDeed, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";

/** Cases that come to a step at least, and the part of all of them at most: of a step nearly all come to, what follows is told as a step of all cases. */
const FEWEST = 60, NOT_ALL = 0.8;
/** Cases that go on one way, and those that go another, at least. */
const HOLDERS = 10;
const MOST_STEPS = 100, TOLD = 2;
/** Standard errors a change must have at least; and to be looked at more closely. */
const ERRORS = 4.5, LOOKED_AT = 4;
/** Of the cases that do both steps, the share that comes to the later one first from which on the two run beside each other. */
const EITHER_WAY = 0.1;
/** Of a change in what comes next, the part that must be one in what comes at all. */
const STAYS = 0.5;

interface Way { after: number; step: number; }

/** `told`: what is said of these cases already: a step that is new, or gone, changes what comes after the one before it. */
export function* onwardChangeSlices({ table: { names, offsets, steps, ids }, running }: Pick<LogCases, "table" | "running">, parts: readonly LogPart[], when: CasePeriods, told: readonly ShareChange[]): Slices<ShareChange[]> {
  const size = ids.length, width = names.length, count = when.periods.length;
  if (width > MOST_STEPS) return [];
  const comes = new Int32Array(width), goes = new Int32Array(width * width), seen = new Int32Array(width).fill(-1), went = new Int32Array(width * width).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at], way = at > offsets[index] ? steps[at - 1] * width + step : -1;
    if (seen[step] !== index) { seen[step] = index; comes[step]++; }
    if (way >= 0 && went[way] !== index) { went[way] = index; goes[way]++; }
  } });
  const askedAt = new Int32Array(width).fill(-1), asked: number[] = [], ways: Way[] = [], wayAt = new Int32Array(width * width).fill(-1);
  for (let after = 0; after < width; after++) {
    if (comes[after] < FEWEST || comes[after] > NOT_ALL * size) continue;
    askedAt[after] = asked.length; asked.push(after);
    for (let step = 0; step < width; step++) { const own = goes[after * width + step]; if (step !== after && own >= HOLDERS && comes[after] - own >= HOLDERS) { wayAt[after * width + step] = ways.length; ways.push({ after, step }); } }
  }
  if (!ways.length) return [];

  // The asked steps each case comes to and the ways it goes on from them, one case after another; and which of two steps it came to first.
  const until = new Int32Array(size + 1), did: number[] = [], first = new Int32Array(width), both = new Int32Array(ways.length), turned = new Int32Array(ways.length);
  seen.fill(-1); went.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at], way = at > offsets[index] ? steps[at - 1] * width + step : -1;
      if (seen[step] !== index) { seen[step] = index; first[step] = at; if (askedAt[step] >= 0) did.push(askedAt[step]); }
      if (way >= 0 && wayAt[way] >= 0 && went[way] !== index) { went[way] = index; did.push(asked.length + wayAt[way]); }
    }
    until[index + 1] = did.length;
    ways.forEach(({ after, step }, at) => { if (seen[after] === index && seen[step] === index) { both[at]++; if (first[step] < first[after]) turned[at]++; } });
  } });
  // Of steps that run beside each other either comes next.
  const beside = ways.map((_, at) => turned[at] > EITHER_WAY * both[at] && turned[at] < (1 - EITHER_WAY) * both[at]);

  // A quick look at every way in every part, for the steps worth asking the whole question of.
  const open = new Float64Array(count), all = new Float64Array(count), flagged = new Set<number>(), width2 = asked.length + ways.length;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (when.of[index] >= 0) { all[when.of[index]]++; if (running[index] === RUNNING) open[when.of[index]]++; } });
  const usable = when.periods.map((_, at) => at).filter((at) => all[at] > 0 && open[at] < UNFINISHED * all[at] && !when.recent?.[at]);
  if (usable.length < 4) return [];
  for (const members of [null, ...parts.map(({ cases }) => cases)]) {
    const tally = new Float64Array(width2 * count);
    yield* inChunks(members?.length ?? size, (from, to) => { for (let place = from; place < to; place++) {
      const index = members ? members[place] : place, period = when.of[index];
      if (period >= 0) for (let at = until[index]; at < until[index + 1]; at++) tally[did[at] * count + period]++;
    } });
    ways.forEach(({ after }, at) => {
      const place = askedAt[after];
      if (beside[at] || flagged.has(place)) return;
      const kept = usable.filter((period) => tally[place * count + period] > 0), held = kept.map((period) => tally[(asked.length + at) * count + period]);
      if (changePoint(kept.map((period) => tally[place * count + period]), held, held, LOOKED_AT, wide)) flagged.add(place);
    });
  }

  const found: ShareChange[] = [];
  for (const place of flagged) {
    const after = asked[place], own = ways.flatMap((way, at) => way.after === after && !beside[at] ? [at] : []), deedAt = new Int32Array(ways.length).fill(-1), comesTo = new Uint8Array(size);
    own.forEach((way, at) => { deedAt[way] = at; });
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = until[index]; at < until[index + 1] && !comesTo[index]; at++) if (did[at] === place) comesTo[index] = 1; });
    const change = yield* changesOf({
      deeds: own.map((way): CaseDeed => ({ kind: "next", after, step: ways[way].step })), among: ways.length, later: true,
      counts: (index) => comesTo[index] === 1, open: (index) => running[index] === RUNNING,
      visit: (index, does) => { for (let at = until[index]; at < until[index + 1]; at++) { const way = did[at] - asked.length; if (way >= 0 && deedAt[way] >= 0) does(deedAt[way]); } },
    }, parts, when, 1, ERRORS);
    found.push(...change);
  }
  const kept: ShareChange[] = [];
  for (const change of found) if (!told.some((other) => says(other, change)) && (yield* comeThere(change))) kept.push(change);
  return kept.sort((a, b) => clear(b) - clear(a)).filter((change, at, sorted) => sorted.findIndex(({ deed }) => (deed as Way).step === (change.deed as Way).step) === at).slice(0, TOLD);

  /**
   * Round LM-C140: whether more, or fewer, of them come to the step at all from there on. With a second opinion put in
   * front of every denial none goes on to the denial any more, and as many are denied as before.
   */
  function* comeThere({ deed, group, at, periods, cases, held }: ShareChange): Slices<boolean> {
    const { after, step } = deed as Way, all = [0, 0], come = [0, 0];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const period = when.of[index];
      if (period < 0 || !periods[period].usable || running[index] === RUNNING || group && !group.holds(index)) continue;
      let event = offsets[index], side = period < at ? 0 : 1;
      while (event < offsets[index + 1] && steps[event] !== after) event++;
      if (event === offsets[index + 1]) continue;
      all[side]++;
      for (event++; event < offsets[index + 1]; event++) if (steps[event] === step) { come[side]++; break; }
    } });
    const gap = held[1] / cases[1] - held[0] / cases[0];
    return all[0] > 0 && all[1] > 0 && (come[1] / all[1] - come[0] / all[0]) / gap >= STAYS;
  }
}

/** Whether a finding told already is about one of the two steps, at about the same time. */
function says({ deed, at }: ShareChange, change: ShareChange): boolean {
  const own = change.deed as Way, named = "step" in deed ? [deed.step, ...(deed.kind === "order" ? [deed.then] : [])] : [];
  return Math.abs(at - change.at) <= 1 && named.some((step) => step === own.after || step === own.step);
}

/** How far beyond chance a change is. */
function clear({ cases, held }: ShareChange): number {
  const [before, since] = held.map((own, side) => own / cases[side]);
  return Math.abs(since - before) / Math.sqrt(before * (1 - before) / cases[0] + since * (1 - since) / cases[1] || 1e-9);
}
