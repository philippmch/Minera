// Round LM-C138: where the cases go on from a step, when that is not as it was.
//
// Three in five of the engineers who are sent an offer decline it since October, one in six did before. Of all the
// applications that came in it is 4% instead of 1%, as most of them are turned down long before there is an offer: far
// too little to be told of what the cases go through (share-changes.ts). So of each step that only some of the cases
// come to, it is asked what those that do come there go on to, in all cases and in every part of them.
//
// Round LM-C190: and by when they came to it, not only by when they started. A reminder goes out six weeks after the fine:
// that since September 39% of them are paid, 72% before, fell on fines of July, August and September alike, and the last
// of these could not be counted yet, as their cases still ran. What follows a reminder is known once it has followed.
import { RUNNING } from "./case-target";
import { changePoint } from "./group-overview";
import { startGroupingSlices, everyGroup } from "./case-groups";
import type { LogClock } from "./log-clock";
import { UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import type { LogCases } from "./over-time";
import { changesOf, wide, type CaseDeed, type ShareChange } from "./share-changes";
import { goesLater } from "./next-steps";
import { newSinceSlices } from "./new-steps";
import { inChunks, type Slices } from "./slices";

/** Cases that come to a step at least, and the part of all of them at most: of a step nearly all come to, what follows is told as a step of all cases. */
const FEWEST = 60, NOT_ALL = 0.8;
/** Cases that go on one way, and those that go another, at least. */
const HOLDERS = 10;
const MOST_STEPS = 100, TOLD = 2;
/** Milliseconds. */
const MINUTE = 60_000, DAY = 1440 * MINUTE;
/** Standard errors a change must have at least; and to be looked at more closely. */
const ERRORS = 4.5, LOOKED_AT = 4;
/** Of the cases that do both steps, the share that comes to the later one first from which on the two run beside each other. */
const EITHER_WAY = 0.1;
/** Of a change in what comes next, the part that must be one in what comes at all. */
const STAYS = 0.5;

/** Round LM-C283: of the finished cases that were at another step, the part that came (back) to the one asked about, from which on a case that stands there may yet. */
const COMES_BACK = 0.2;

interface Way { after: number; step: number; }
interface Reached { when: CasePeriods; stands: Uint8Array; }

/** `told`: what is said of these cases already: a step that is new, or gone, changes what comes after the one before it. */
export function* onwardChangeSlices({ table, running, end: made }: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "end">>, parts: readonly LogPart[], when: CasePeriods, told: readonly ShareChange[], clock: LogClock | null = null): Slices<ShareChange[]> {
  const { names, offsets, steps, ids, ends } = table, size = ids.length, width = names.length, count = when.periods.length;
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

  const back = yield* comesBackSlices();

  // A quick look at every way in every part, for the steps worth asking the whole question of.
  const open = new Float64Array(count), all = new Float64Array(count), flagged = new Set<number>(), width2 = asked.length + ways.length, everyone = [null, ...parts.map(({ cases }) => cases)];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (when.of[index] >= 0) { all[when.of[index]]++; if (running[index] === RUNNING) open[when.of[index]]++; } });
  const usable = when.periods.map((_, at) => at).filter((at) => all[at] > 0 && open[at] < UNFINISHED * all[at] && !when.recent?.[at]);
  if (usable.length >= 4) for (const members of everyone) {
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

  const found: ShareChange[] = [], reached = new Map<ShareChange, Reached>();
  for (const place of flagged) found.push(...yield* searched(place, when, (index) => running[index] === RUNNING, true));
  // Round LM-C190: the steps nothing is found of by when the cases started.
  if (clock) for (const [place, by] of yield* mayHaveChanged(clock, asked.map((after, place) => found.some(({ deed }) => (deed as Way).after === after) || !ways.some((way, at) => way.after === after && !beside[at]) ? -1 : place).filter((place) => place >= 0))) {
    for (const change of yield* searched(place, by.when, (index) => by.stands[index] === 1, false)) { found.push({ ...change, reached: asked[place] }); reached.set(found.at(-1)!, by); }
  }
  const kept: ShareChange[] = [], fresh = found.length ? yield* newSinceSlices(table) : new Float64Array(0);
  for (const change of found) {
    if (told.some((other) => says(other, change, periodIn(change)))) continue;
    // Round SY: where a second signature is asked for since April, whoever complains meanwhile goes on to it: "Since Feb 2026 53% of the cases … that come to “Complaint received” go straight on to “Second signature”, none before".
    const { step: into } = change.deed as Way;
    if (!Number.isNaN(fresh[into]) && told.some(({ deed }) => deed.kind !== "next" && "step" in deed && deed.step === into)) continue;
    const come = yield* comeThere(change);
    // Round LM-C208: under 1% of the fines are paid right after the notice, 23% later on: "go on to “Payment”" had it that nobody pays.
    if (come) kept.push(comeLater(change, come) ? { ...change, deed: { ...change.deed as CaseDeed & { kind: "next" }, straight: true } } : change);
  }
  return kept.sort((a, b) => clear(b) - clear(a)).filter((change, at, sorted) => sorted.findIndex(({ deed }) => (deed as Way).step === (change.deed as Way).step) === at).slice(0, TOLD);

  /** What the cases that come to a step go on to more or less often since some period. */
  function* searched(place: number, periods: CasePeriods, open: (index: number) => boolean, later: boolean): Slices<ShareChange[]> {
    const after = asked[place], own = ways.flatMap((way, at) => way.after === after && !beside[at] ? [at] : []), deedAt = new Int32Array(ways.length).fill(-1), comesTo = new Uint8Array(size);
    own.forEach((way, at) => { deedAt[way] = at; });
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = until[index]; at < until[index + 1] && !comesTo[index]; at++) if (did[at] === place) comesTo[index] = 1; });
    return yield* changesOf({
      deeds: own.map((way): CaseDeed => ({ kind: "next", after, step: ways[way].step })), among: later ? ways.length : 2 * ways.length, ...(later ? { later } : {}), soon: { table, end: made, ...(later ? {} : { from: after }) },
      counts: (index) => comesTo[index] === 1, open,
      visit: (index, does) => { for (let at = until[index]; at < until[index + 1]; at++) { const way = did[at] - asked.length; if (way >= 0 && deedAt[way] >= 0) does(deedAt[way]); } },
    }, parts, periods, 1, ERRORS);
  }

  /**
   * Round LM-C283: from which steps (`step * width + after`) cases come back to one. A home is offered again to whoever refuses the first, six weeks
   * later: of those who had their first offer in October half waited for the second, and "since October 87% of the cases that come to “Offer
   * made” go on to “Offer accepted”, 98% before" was told of them. They have not gone on another way, they are not through.
   */
  function* comesBackSlices(): Slices<Uint8Array> {
    const was = new Int32Array(width), again = new Int32Array(width * width), known = new Int32Array(width).fill(-1), behind: number[] = [];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (running[index] === RUNNING) continue;
      behind.length = 0;
      for (let at = offsets[index + 1] - 1; at >= offsets[index]; at--) {
        const step = steps[at];
        // From the end on, so the last time a case is at a step is met first.
        if (known[step] === index) continue;
        known[step] = index; was[step]++;
        for (const after of behind) again[step * width + after]++;
        behind.push(step);
      }
    } });
    return Uint8Array.from(again, (cases, at) => { const step = Math.floor(at / width); return Number(at % width !== step && cases >= COMES_BACK * was[step] && was[step] > 0); });
  }

  /** The cases by the period they first came to a step in, and those that still stand at it, or may come to it again. */
  function* reachedSlices(after: number, clock: LogClock, moment: number): Slices<Reached | null> {
    const moments = new Map<number, number>(), momentOf = new Int32Array(size).fill(-1), some: number[] = [], stands = new Uint8Array(size), of = new Int16Array(size).fill(-1);
    // One time of each moment is asked for its period, not every case's.
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (when.of[index] < 0) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== after) at++;
      if (at < offsets[index + 1] && !Number.isNaN(ends[at])) {
        const own = Math.floor(ends[at] / moment), known = moments.get(own);
        momentOf[index] = known ?? some.length;
        if (known === undefined) { moments.set(own, some.length); some.push(ends[at]); }
      }
      if (running[index] === RUNNING && at < offsets[index + 1]) { const last = steps[offsets[index + 1] - 1]; if (last === after || back[last * width + after]) stands[index] = 1; }
    } });
    const times = Float64Array.from(some), grouping = yield* startGroupingSlices({ first: times, last: times, seconds: times }, clock, null), periods = grouping ? everyGroup(grouping) : [];
    if (periods.length < 4) return null;
    const periodOf = some.map((_, at) => periods.findIndex((period) => period.holds(at)));
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (momentOf[index] >= 0) of[index] = periodOf[momentOf[index]]; });
    return { when: { periods, of, seconds: when.seconds }, stands };
  }

  /** The quick look at the ways on from some steps by when the cases came to each: one going through of a part's cases for all of these steps. */
  function* mayHaveChanged(clock: LogClock, places: readonly number[]): Slices<Map<number, Reached>> {
    // Of each entry of `did`: the period the case came to the step in that it is, or goes on from, and whether it still stands there.
    const periodAt = new Int16Array(did.length).fill(-1), standsAt = new Uint8Array(did.length), periodsOf = new Map<number, CasePeriods["periods"]>(), placeOf = Int32Array.from({ length: width2 }, (_, at) => at < asked.length ? at : beside[at - asked.length] ? -1 : askedAt[ways[at - asked.length].after]);
    // No period begins within a quarter of an hour, in any time zone; those of a day may be minutes.
    let first = Infinity, last = -Infinity;
    yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) { if (ends[at] < first) first = ends[at]; if (ends[at] > last) last = ends[at]; } });
    const moment = last - first > 3 * DAY ? 15 * MINUTE : MINUTE;
    for (const place of places) {
      const by = yield* reachedSlices(asked[place], clock, moment);
      if (!by) continue;
      periodsOf.set(place, by.when.periods);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (by.when.of[index] >= 0) for (let at = until[index]; at < until[index + 1]; at++) if (placeOf[did[at]] === place) {
        periodAt[at] = by.when.of[index];
        if (did[at] === place) standsAt[at] = by.stands[index];
      } });
    }
    const most = Math.max(0, ...Array.from(periodsOf.values(), ({ length }) => length)), may = new Set<number>();
    if (most) for (const members of everyone) {
      if (may.size === periodsOf.size) break;
      const tally = new Float64Array(width2 * most), standing = new Float64Array(asked.length * most);
      yield* inChunks(members?.length ?? size, (from, to) => { for (let place = from; place < to; place++) {
        const index = members ? members[place] : place;
        for (let at = until[index]; at < until[index + 1]; at++) if (periodAt[at] >= 0) { tally[did[at] * most + periodAt[at]]++; if (standsAt[at]) standing[did[at] * most + periodAt[at]]++; }
      } });
      for (const [place, { length }] of periodsOf) {
        if (may.has(place)) continue;
        const kept = Array.from({ length }, (_, at) => at).filter((at) => tally[place * most + at] > 0 && standing[place * most + at] < UNFINISHED * tally[place * most + at]), came = kept.map((at) => tally[place * most + at]);
        if (kept.length >= 4 && ways.some((_, way) => { if (placeOf[asked.length + way] !== place) return false; const held = kept.map((at) => tally[(asked.length + way) * most + at]); return changePoint(came, held, held, LOOKED_AT, wide) !== null; })) may.add(place);
      }
    }
    const answer = new Map<number, Reached>();
    for (const place of places) if (may.has(place)) {
      const of = new Int16Array(size).fill(-1), stands = new Uint8Array(size);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = until[index]; at < until[index + 1]; at++) if (did[at] === place) { of[index] = periodAt[at]; stands[index] = standsAt[at]; break; } });
      answer.set(place, { when: { periods: periodsOf.get(place)!, of, seconds: when.seconds }, stands });
    }
    return answer;
  }

  /** The place among the periods the cases started in of the one a change is since. */
  function periodIn({ at, from, reached }: ShareChange): number {
    if (reached === undefined) return at;
    let place = 0;
    when.periods.forEach((period, own) => { if (period.from !== undefined && period.from <= from) place = own; });
    return place;
  }

  /**
   * Round LM-C140: whether more, or fewer, of them come to the step at all from there on. With a second opinion put in
   * front of every denial none goes on to the denial any more, and as many are denied as before. The shares that come to it
   * before and since, or null where they are as they were.
   */
  function* comeThere(change: ShareChange): Slices<readonly [number, number] | null> {
    const { deed, group, at, periods, cases, held } = change, { after, step } = deed as Way, all = [0, 0], come = [0, 0], by = reached.get(change), of = by?.when.of ?? when.of;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const period = of[index];
      if (period < 0 || !periods[period].usable || (by ? by.stands[index] === 1 : running[index] === RUNNING) || group && !group.holds(index)) continue;
      let event = offsets[index], side = period < at ? 0 : 1;
      while (event < offsets[index + 1] && steps[event] !== after) event++;
      if (event === offsets[index + 1]) continue;
      all[side]++;
      for (event++; event < offsets[index + 1]; event++) if (steps[event] === step) { come[side]++; break; }
    } });
    const gap = held[1] / cases[1] - held[0] / cases[0];
    return all[0] > 0 && all[1] > 0 && (come[1] / all[1] - come[0] / all[0]) / gap >= STAYS ? [come[0] / all[0], come[1] / all[1]] : null;
  }
}

/** Whether a finding told already is about one of the two steps, at about the same time. */
function says({ deed, at }: ShareChange, change: ShareChange, since: number): boolean {
  const own = change.deed as Way, named = "step" in deed ? [deed.step, ...(deed.kind === "order" ? [deed.then] : [])] : [];
  return Math.abs(at - since) <= 1 && named.some((step) => step === own.after || step === own.step);
}

/** Whether notably more of the cases come to the step at all than go there at once. */
const comeLater = ({ cases, held }: ShareChange, come: readonly [number, number]): boolean => come.some((share, side) => goesLater(held[side] / cases[side], share));

/** How far beyond chance a change is. */
function clear({ cases, held }: ShareChange): number {
  const [before, since] = held.map((own, side) => own / cases[side]);
  return Math.abs(since - before) / Math.sqrt(before * (1 - before) / cases[0] + since * (1 - since) / cases[1] || 1e-9);
}
