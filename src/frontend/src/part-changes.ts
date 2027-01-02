// Round LM-C102: which cases take longer than they did.
//
// "Since October cases take a day longer" is where the search begins, not where it ends: it is one team's, one product's
// or one customer's, and where that part is small the log as a whole shows nothing at all. Each part of the log is looked
// at by itself here, beside all the other cases in the same time: what slowed them all down is no part's own.
import { BEFORE, SINCE, spanHoldsSlices, type SideOf } from "./as-soon";
import { handsText, type NewHands } from "./change-hands";
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { partGroupingSlices, type CaseGroup } from "./case-groups";
import { kindColumns, NO_VALUE } from "./case-columns";
import { RUNNING } from "./case-target";
import { goesOnLater, inFull, meansDiffer, reasonsText, saysItAll, texts, type ComparisonText, type GroupName, type Told } from "./compare";
import { changePoint, fewMake, halfWords } from "./group-overview";
import type { LogClock } from "./log-clock";
import { casePeriodSlices, enoughFor, errorsOfFew, FEWEST, logPartSlices, mostlyOthers, sinceWords, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import { besideOddPeriod, oddPeriods, oddText } from "./odd-period";
import type { LogCases } from "./over-time";
import { withSameWorkSlices } from "./same-work";
import { goneWithout, mainlyFrom, originTimes, type CaseDeed, type ChangeOrigin } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";
import { onlyThoseText, type OnlyThose } from "./times-spared";
import type { CaseTime } from "./value-changes";

export interface PartChange {
  group: CaseGroup;
  /** Round SG: another part of the log that is (nearly) the same cases, in words: the one region a team works for. `all`: the very same. */
  alike?: { words: string; all: boolean };
  /** Round LM-C114: the ranges it is of, where it is told of several beside each other. */
  joined?: readonly CaseGroup[];
  /** The first period of the slower (or quicker) ones. */
  since: GroupName;
  /** Its first day ("2025-10-01"). */
  from: string;
  /** Its cases before and from then on, and their average durations; and those of all other cases. */
  cases: readonly [number, number];
  mean: readonly [number, number];
  others: readonly [number, number];
  /** Round LM-C103: its cases by the period they started in, and the first of the changed ones. */
  periods: readonly { name: string; cases: number; mean: number; /** Too many of the period's cases still run to count it. */ usable: boolean; /** Round SU: an odd period of all cases, which the figures leave out. */ odd?: true }[];
  at: number;
  /** Round LM-C104: where most of the difference comes from: what an average one of its cases spends there from then on less what it spent before. */
  reasons?: readonly (CaseTime & { gap: number })[];
  /** Round LM-C105: which other changes of the log it comes from. */
  origins?: readonly ChangeOrigin[];
  /** Round LM-C264: how long half of its cases take at most from then on, where a few that take far longer make up the average. */
  half?: number;
  /** Round LM-C140: its cases are told by a step they go through, not by what they are. */
  ofStep?: true;
  /** Round LM-C114: who does the step now that most of the difference goes by before. */
  hands?: NewHands;
  /** Round TH: the value of another column whose cases among them it is (times-spared.ts). */
  only?: OnlyThose;
  /** Round LM-C166: only its cases that get to the end are counted, in a log that many leave off in on the way (how-far.ts). */
  ended?: true;
}

/** Standard errors a change must have: hundreds of parts are looked at. Parts told at most. */
const ERRORS = 4.5, TOLD = 3;
/** Round SJ: the part of the cases of a person and of a column's value of the same name that must be both, for the column to be told. */
const SAME_ONES = 0.85;
/** Round SR: how much of what a part changed beyond the others must be left without the period that speaks for it most. */
const STAYS_BESIDE = 0.35;
/** Round SS: how far from its usual a period of all others must be to be taken for a spell. */
const A_SPELL = 0.2;
/** Of one kind the others there must be in each period, and the part of its cases that must be of such kinds. */
const BESIDE = 5, SHARED = 0.8;
/** Round ST: the part of a person's change from which on it only comes of the kinds of case they get since then. */
const OF_THEIR_KINDS = 0.6;
/** Of a step's change, how much there may be among the cases outside a column's part for it to lie in that part. */
const STILL = 0.25;

interface Candidate { part: LogPart; own: Sums; rest: Sums; /** Round SU: without the `odd` ones. */ usable: number[]; odd: readonly number[]; start: number; gap: number; weight: number }
interface Sums { timed: number[]; sums: number[]; squares: number[]; still: number[]; all: number[]; }

/** The parts of the log whose cases take longer or shorter since some period while the others do not, the clearest first. */
export function* partChangeSlices({ table, running, end }: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "end">>, all: readonly LogPart[], { periods, of, seconds, recent, measure, ended }: CasePeriods): Slices<PartChange[]> {
  const size = table.ids.length, told = new Uint8Array(size), every = new Uint8Array(size), empty = (): Sums => ({ timed: periods.map(() => 0), sums: periods.map(() => 0), squares: periods.map(() => 0), still: periods.map(() => 0), all: periods.map(() => 0) });
  function* tally(members: Int32Array | null, out: Uint8Array): Slices<Sums> {
    const to = empty();
    yield* inChunks(members?.length ?? size, (from, until) => { for (let place = from; place < until; place++) {
      const index = members ? members[place] : place, at = of[index], took = seconds[index];
      if (at < 0 || out[index]) continue;
      to.all[at]++; to.timed[at]++; to.sums[at] += took; to.squares[at] += took * took;
      if (running[index] === RUNNING) to.still[at]++;
    } });
    return to;
  }
  const without = (whole: Sums, own: Sums): Sums => { const less = (key: keyof Sums) => whole[key].map((value, at) => value - own[key][at]); return { timed: less("timed"), sums: less("sums"), squares: less("squares"), still: less("still"), all: less("all") }; };
  // Periods whose cases have not all finished read short.
  const usableOf = (own: Sums, rest: Sums) => periods.map((_, at) => at).filter((at) => own.still[at] < UNFINISHED * Math.max(1, own.all[at]) && rest.still[at] < UNFINISHED * Math.max(1, rest.all[at]) && own.timed[at] + rest.timed[at] > 0 && !recent?.[at]);
  /** Round SU: those of them in which all other cases took far longer or shorter than before and after (odd-period.ts). */
  const oddOf = (rest: Sums, usable: readonly number[]) => { const pick = (values: readonly number[]) => usable.map((at) => values[at]), odd = pick(rest.timed).some((cases) => cases < BESIDE) ? [] : oddPeriods({ timed: pick(rest.timed), sums: pick(rest.sums), squares: pick(rest.squares) }, (usual) => A_SPELL * usual); return usable.length - odd.length < 4 ? [] : odd.map((at) => usable[at]); };
  /** The average durations before period `start` and from it on, of the part's cases and of the others, and by how many standard errors they changed otherwise. */
  const held = (own: Sums, rest: Sums, usable: readonly number[], start: number) => {
    const sides = (values: readonly number[]) => [false, true].map((late) => usable.reduce((total, at) => total + (at >= start === late ? values[at] : 0), 0)) as unknown as readonly [number, number];
    const averages = (of: Sums) => { const cases = sides(of.timed), sums = sides(of.sums), squares = sides(of.squares); return { cases, sums, squares, mean: [sums[0] / cases[0], sums[1] / cases[1]] as const, spread: [0, 1].reduce((total, side) => total + Math.max(0, squares[side] / cases[side] - (sums[side] / cases[side]) ** 2) / cases[side], 0) }; };
    const part = averages(own), others = averages(rest), gap = part.mean[1] - part.mean[0], beside = others.mean[1] - others.mean[0];
    return { ...part, others, gap, beside, weight: Math.abs(gap - beside) / Math.sqrt(part.spread + others.spread) };
  };
  /**
   * Round SR: a lathe stood still for five days of April, and since May all shafts and gears wait longer for the furnace: "Since Apr 2026 cases with Machine “CNC-02”
   * take 9 hours longer, 3.9 of them between “Cutting” and “Turning”" was both in one, as the housings among the other cases see neither a lathe nor the furnace.
   * Beside others of the same kinds, column by column, some of the change must be left without the period that speaks for it most.
   */
  function* lastsBeside({ part, own, rest, usable, start, gap }: Candidate): Slices<boolean> {
    const more = gap - held(own, rest, usable, start).beside, way = Math.sign(more), before = usable.filter((at) => at < start), since = usable.filter((at) => at >= start && own.timed[at] > 0);
    const left = (theirs: (at: number) => number): boolean => {
      const apart = (among: readonly number[]) => { const seen = among.filter((at) => own.timed[at] > 0 && !Number.isNaN(theirs(at))), cases = seen.reduce((sum, at) => sum + own.timed[at], 0); return seen.reduce((sum, at) => sum + own.sums[at] - own.timed[at] * theirs(at), 0) / cases; };
      const usual = apart(before), further = (at: number) => way * (apart([at]) - usual) * own.timed[at], furthest = since.reduce((one, at) => further(at) > further(one) ? at : one, since[0]);
      const rest = way * (apart(since.length < 2 ? since : since.filter((at) => at !== furthest)) - usual);
      return Number.isNaN(rest) || rest >= STAYS_BESIDE * Math.abs(more);
    };
    if (!left((at) => rest.sums[at] / rest.timed[at])) return false;
    const members = new Uint8Array(size), count = periods.length;
    for (const index of part.cases) members[index] = 1;
    for (const { of: kind, values } of kindColumns(table.columns, table.people?.names ?? []).filter((column) => column.tells && !column.late && table.columns!.get(part.by) !== column)) {
      const width = values.length, cases = new Float64Array(width * count), sums = new Float64Array(width * count), mine = new Float64Array(width);
      yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
        const value = kind[index], at = of[index];
        if (value === NO_VALUE || at < 0 || told[index]) continue;
        if (members[index]) mine[value]++; else if (!Number.isNaN(seconds[index])) { cases[value * count + at]++; sums[value * count + at] += seconds[index]; }
      } });
      // Of the kinds that others have as well in every period.
      const shared = values.map((_, value) => value).filter((value) => mine[value] > 0 && usable.every((at) => cases[value * count + at] >= BESIDE)), all = shared.reduce((sum, value) => sum + mine[value], 0);
      if (all >= SHARED * mine.reduce((one, other) => one + other, 0) && !left((at) => shared.reduce((sum, value) => sum + mine[value] * sums[value * count + at] / cases[value * count + at], 0) / all)) return false;
    }
    return true;
  }
  /**
   * Round ST: since June normal blood counts are released by themselves, and a laboratory's doctors see the cultures, which take a day and a half, and few others: "Since Jun 2026 cases
   * “Dr. Otte” worked on take 5.7 hours longer", and the same of three colleagues. Nobody is told of for what only comes of the kinds of case they get now: how long each kind took them before says how much.
   */
  function* getsOtherCases({ part, own, usable, start }: Candidate): Slices<boolean> {
    if (part.by !== "resource") return false;
    const side = new Int8Array(periods.length).fill(-1), sides = (values: readonly number[]) => [false, true].map((late) => usable.reduce((total, at) => total + (at >= start === late ? values[at] : 0), 0));
    for (const at of usable) side[at] = Number(at >= start);
    const cases = sides(own.timed), sums = sides(own.sums), gap = sums[1] / cases[1] - sums[0] / cases[0];
    for (const { of: kind, values } of kindColumns(table.columns, table.people?.names ?? []).filter((column) => column.tells && !column.late)) {
      const width = values.length, times = [new Float64Array(width), new Float64Array(width)], took = new Float64Array(width);
      yield* inChunks(part.cases.length, (from, until) => { for (let place = from; place < until; place++) {
        const index = part.cases[place], at = of[index] < 0 ? -1 : side[of[index]], value = kind[index];
        if (at < 0 || value >= width || told[index] || Number.isNaN(seconds[index])) continue;
        times[at][value]++;
        if (!at) took[value] += seconds[index];
      } });
      // Of the kinds they had before as well.
      let moved = 0, known = 0;
      for (let value = 0; value < width; value++) if (times[0][value] >= BESIDE) { known += times[1][value]; moved += (times[1][value] / cases[1] - times[0][value] / cases[0]) * (took[value] / times[0][value] - sums[0] / cases[0]); }
      if (known >= SHARED * cases[1] && moved / gap >= OF_THEIR_KINDS) return true;
    }
    return false;
  }
  /**
   * Round SS: a hailstorm in March brought claims that take a week more, in every workshop. One of them has needed nine days more since June, and as its cases of March had
   * taken as long nothing was told of it, but that "cases with Claim type “Collision” take 2.8 days longer". So where the others had such a month, it is looked for beside them.
   */
  function withoutSpell(own: Sums, rest: Sums, usable: readonly number[]): ReturnType<typeof changePoint> {
    if (usable.some((at) => rest.timed[at] < BESIDE)) return null;
    const pick = (values: readonly number[]) => usable.map((at) => values[at]);
    return besideOddPeriod({ timed: pick(own.timed), sums: pick(own.sums), squares: pick(own.squares) }, usable.map((at) => rest.sums[at] / rest.timed[at]), (usual) => A_SPELL * usual, 0.5, ({ timed, sums, squares }) => changePoint(timed, sums, squares, ERRORS, undefined, "more"));
  }
  const whole = yield* tally(null, every);
  let parts = [...all];
  const found: PartChange[] = [];
  while (found.length < TOLD && parts.length) {
    const again: LogPart[] = [], likely: Candidate[] = [], left = found.length ? yield* tally(null, told) : whole;
    for (const part of parts) {
      const own = yield* tally(part.cases, told), rest = without(left, own), over = usableOf(own, rest), odd = oddOf(rest, over), usable = over.filter((at) => !odd.includes(at));
      const pick = (values: readonly number[]) => usable.map((at) => values[at]), split = changePoint(pick(own.timed), pick(own.sums), pick(own.squares), ERRORS, undefined, "more") ?? withoutSpell(own, rest, usable);
      if (!split || !enoughFor(split.cases, split.mean)) continue;
      again.push(part);
      const start = usable[split.at], { gap, beside, weight, others } = held(own, rest, usable, start);
      if (Math.min(...others.cases) < FEWEST || part.sameWork?.(start) === false) continue;
      // The others changed less than half as much, and by less beyond chance.
      if (Math.sign(gap) * beside >= 0.5 * Math.abs(gap) || weight < errorsOfFew(ERRORS, Math.min(...split.cases))) continue;
      if (part.by === "step" && mostlyOthers(split.cases, [0, 1].map((side) => split.cases[side] + others.cases[side]) as [number, number])) continue;
      likely.push({ part, own, rest, usable, odd, start, gap, weight });
    }
    likely.sort((a, b) => b.weight - a.weight);
    let best: { change: PartChange; part: LogPart } | null = null;
    for (const item of likely) {
      if (!(yield* lastsBeside(item)) || (yield* getsOtherCases(item))) continue;
      const change = yield* changeOf(item);
      if (change) { best = { part: item.part, change }; break; }
    }
    if (best?.change.ofStep) best = (yield* inColumn(best.part, best.change)) ?? best;
    else if (best?.part.by === "resource") best = (yield* byItsColumn(best.part, likely)) ?? best;
    if (!best) break;
    const { change, part } = best, twin = part.column ? likely.find((item) => item.part.by !== part.by && item.part.column && onePart(...inBoth(item.part.cases, part.cases)))?.part : undefined;
    if (twin) { const [both, either] = inBoth(twin.cases, part.cases); change.alike = { words: twin.group.name.words, all: both === either }; }
    found.push(change);
    // What the others have in common with it is no news: the next is looked for among the cases left.
    for (const index of part.cases) told[index] = 1;
    parts = again.filter((other) => other !== part);
  }
  return found;

  /** Round SJ: "cases “Swift Parcel” worked on take 3.5 days longer" of the orders with the carrier “Swift Parcel”: what the cases are says it better than who was at work, where a column names the same one. */
  function* byItsColumn(who: LogPart, likely: readonly Parameters<typeof changeOf>[0][]): Slices<{ part: LogPart; change: PartChange } | null> {
    const named = `“${who.group.name.short}”`, item = likely.find(({ part }) => part.column && part.group.name.words.endsWith(` ${named}`) && ((both, either) => both >= SAME_ONES * either)(...inBoth(part.cases, who.cases)));
    const change = item && (yield* changeOf(item));
    return change ? { part: item.part, change } : null;
  }

  function* changeOf({ part, own, rest, usable, odd: oddOnes, start, gap }: Omit<Candidate, "weight">): Slices<PartChange | null> {
    // Among the cases left it is a finding of its own; it is told of all the part's cases, so it must hold for them: of the
    // telephone claims from Brisbane "14 minutes on average" was said of the fifth left once those decided were told.
    const ownAll = found.length ? yield* tally(part.cases, every) : own, restAll = found.length ? without(whole, ownAll) : rest, over = found.length ? usableOf(ownAll, restAll) : usable, odd = found.length ? oddOf(restAll, over) : oddOnes, counted = over.filter((at) => !odd.includes(at));
    const figures = held(ownAll, restAll, counted, start), [before, since] = figures.cases;
    if (found.length && !(Math.sign(figures.gap) === Math.sign(gap) && Math.sign(gap) * figures.beside < 0.75 * Math.abs(figures.gap) && figures.weight >= ERRORS && Math.abs(figures.gap) >= Math.max(Math.min(60, 0.2 * figures.mean[0]), 0.1 * figures.mean[0]) && meansDiffer(figures.sums[0], figures.squares[0], before, figures.sums[1], figures.squares[1], since, ERRORS))) return null;
    // Round OX: nor of cases that are quicker only as the slow ones are not over yet.
    if (figures.gap < 0 && measure && !(yield* quickerBy(figures.gap, part, counted, start, measure))) return null;
    const row = periods.map((period, at) => ({ name: period.name.short, cases: ownAll.timed[at], mean: ownAll.timed[at] ? ownAll.sums[at] / ownAll.timed[at] : NaN, usable: counted.includes(at), ...(odd.includes(at) ? { odd: true as const } : {}) }));
    return { group: part.group, since: periods[start].name, from: periods[start].from ?? "", cases: figures.cases, mean: figures.mean, others: figures.others.mean, periods: row, at: start, ...halfOf(part.cases, counted, start, figures.mean), ...(part.by === "step" ? { ofStep: true as const } : {}) };
  }

  function halfOf(members: Int32Array, counted: readonly number[], start: number, mean: readonly [number, number]): { half?: number } {
    const side = periods.map((_, at) => !counted.includes(at) ? -1 : at >= start ? 1 : 0), own: number[][] = [[], []];
    for (const index of members) if (!every[index] && of[index] >= 0 && side[of[index]] >= 0) own[side[of[index]]].push(seconds[index]);
    const [before, since] = own.map((times) => middleOf(ascending(times)));
    return fewMake(mean, [before, since]) ? { half: since } : {};
  }

  /** Whether a part's cases take less since period `start` when those before it are read no further either (as-soon.ts). */
  function* quickerBy(gap: number, { by, group: { id, given }, cases }: LogPart, counted: readonly number[], start: number, measure: SpanMeasure): Slices<boolean> {
    const own = new Uint8Array(size), side = new Int8Array(periods.length).fill(-1), sideOf: SideOf = (index) => own[index] && of[index] >= 0 ? side[of[index]] : -1;
    for (const index of cases) own[index] = 1;
    for (const at of counted) side[at] = at >= start ? SINCE : BEFORE;
    const step = by === "step" && given !== undefined ? given : null, times = id.startsWith("again:") ? 2 : 1;
    return yield* spanHoldsSlices(gap, table, sideOf, end, measure, step === null && !ended ? undefined : (index, { offsets, steps }, cut) => {
      if (ended && cut) return false;
      let done = 0;
      if (step !== null) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) done++;
      return step === null || done >= times;
    }, (index) => running[index] === RUNNING);
  }

  /**
   * Round LM-C140: "cases going through “Parts received” take 3.6 days longer" where only the trains of one series wait
   * longer for their parts: whoever waits for them goes through it, and which cases those are is the news. So the part of a
   * column that all of a step's change lies in is told instead, by the same period.
   */
  function* inColumn(step: LogPart, change: PartChange): Slices<{ part: LogPart; change: PartChange } | null> {
    const gap = change.mean[1] - change.mean[0], sideOf = new Int8Array(size).fill(-1);
    for (const index of step.cases) if (of[index] >= 0 && change.periods[of[index]].usable) sideOf[index] = of[index] >= change.at ? 1 : 0;
    const total = sidesOf(step.cases);
    let best: { part: LogPart; change: PartChange } | null = null, clearest = ERRORS - 1;
    for (const part of all) {
      if (!part.column || part.cases.length < 2 * FEWEST) continue;
      const own = sidesOf(part.cases), rest = { cases: total.cases.map((cases, side) => cases - own.cases[side]), sums: total.sums.map((sum, side) => sum - own.sums[side]) }, longer = ({ cases, sums }: { cases: number[]; sums: number[] }) => Math.sign(gap) * (sums[1] / cases[1] - sums[0] / cases[0]);
      yield;
      if (Math.min(...own.cases, ...rest.cases) < FEWEST || !(longer(rest) <= STILL * Math.abs(gap)) || !(longer(own) >= Math.abs(gap))) continue;
      const counted = yield* tally(part.cases, every), others = without(whole, counted), over = usableOf(counted, others), odd = oddOf(others, over), usable = over.filter((at) => !odd.includes(at)), { weight } = held(counted, others, usable, change.at);
      if (!(weight > clearest)) continue;
      const told = yield* changeOf({ part, own: counted, rest: others, usable, odd, start: change.at, gap });
      if (told && Math.min(...told.cases) >= FEWEST) { clearest = weight; best = { part, change: told }; }
    }
    return best;

    function sidesOf(members: Int32Array): { cases: number[]; sums: number[] } {
      const cases = [0, 0], sums = [0, 0];
      for (const index of members) if (sideOf[index] >= 0) { cases[sideOf[index]]++; sums[sideOf[index]] += seconds[index]; }
      return { cases, sums };
    }
  }
}

/** Round SG: how much of the cases of either must be the same ones, for two parts of the log to be one. */
const ONE_PART = 0.9;
export const onePart = (both: number, either: number): boolean => both >= ONE_PART * either;
/** How many cases are in both of two lists of places in their order, and in either. */
function inBoth(one: Int32Array, other: Int32Array): [both: number, either: number] {
  let both = 0;
  for (let a = 0, b = 0; a < one.length && b < other.length;) if (one[a] === other[b]) { both++; a++; b++; } else if (one[a] < other[b]) a++; else b++;
  return [both, one.length + other.length - both];
}

/** Round LM-C104: a finding with the times between steps that make up most of it: "2 days more between “Send order” and “Goods receipt”". */
export function* partReasonSlices({ table }: Pick<LogCases, "table">, part: LogPart, change: PartChange, { of }: CasePeriods, measure: SpanMeasure): Slices<PartChange> {
  const reasons = yield* timeGapSlices(table, part.cases, (index) => { const at = of[index]; return at < 0 || !change.periods[at].usable ? -1 : at < change.at ? 0 : 1; }, change.cases, change.mean[1] - change.mean[0], measure);
  return reasons.length ? { ...change, reasons } : change;
}

/** The times between steps that make up most of how much longer some cases (`sideOf`: 1) take on average than others (0; -1: neither), the first two. */
export function* timeGapSlices(table: LogCases["table"], members: Int32Array, sideOf: (index: number) => number, [before, since]: readonly [number, number], gap: number, measure: SpanMeasure): Slices<(CaseTime & { gap: number })[]> {
  interface Entry { from: number | null; to: number; sums: [number, number]; squares: [number, number]; own: number; last: number }
  const count = table.names.length, entries = new Map<number, Entry>(), touched: Entry[] = [];
  // Round LM-C108: where steps go on side by side, the time from the one a step waits for, not from whichever came before it.
  const walk = yield* caseTimesWalk(table, measure);
  yield* inChunks(members.length, (lower, upper) => { for (let place = lower; place < upper; place++) {
    const index = members[place], side = sideOf(index);
    if (side < 0) continue;
    walk(index, (from, to, spent) => {
      const key = (from ?? count) * (count + 1) + to;
      let entry = entries.get(key);
      if (!entry) entries.set(key, entry = { from, to, sums: [0, 0], squares: [0, 0], own: 0, last: -1 });
      if (entry.last !== index) { entry.last = index; entry.own = 0; touched.push(entry); }
      entry.own += spent;
    });
    for (const entry of touched) { entry.sums[side] += entry.own; entry.squares[side] += entry.own * entry.own; }
    touched.length = 0;
  } });
  const times = Array.from(entries.values(), ({ from, to, sums, squares }) => ({ kind: "time" as const, from, to, gap: sums[1] / since - sums[0] / before, turned: !sums[0] || !sums[1], apart: meansDiffer(sums[0], squares[0], before, sums[1], squares[1], since, 4) })), later = goesOnLater(times);
  return times.filter((time) => time.apart && (time.turned || later(time))).map(({ kind, from, to, gap }) => ({ kind, from, to, gap })).filter((reason) => Math.sign(reason.gap) === Math.sign(gap) && Math.abs(reason.gap) >= 0.1 * Math.abs(gap)).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 2).filter((_, place, [most]) => !place || !saysItAll(most.gap, gap));
}

/** The same, of every part of a log: its columns' values, the steps cases go through and the people who work on them. */
export function* partChangesOfLogSlices(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure): Slices<PartChange[]> {
  const when = yield* casePeriodSlices(cases.table, clock, measure, cases.later);
  return when ? yield* partChangeSlices(cases, yield* withSameWorkSlices(yield* logPartSlices(yield* partGroupingSlices(traces, cases.table, breakdowns), traces.length), cases.table, when.of, when.periods.length, cases.running), when) : [];
}

export const partChangeSentence = (change: PartChange, duration: (seconds: number) => string, names: readonly string[] = []): ComparisonText[] => inFull(partChangeTold(change, duration, names));

/** "Since Oct 2025 cases with Team “Network” take 2.1 days longer: 6 days on average, 3.9 days before. The other cases take 3.8 days, 3.7 days before." */
export function partChangeTold({ group, alike, since, mean, half, others, reasons, origins, hands, only, ended, periods }: PartChange, duration: (seconds: number) => string, names: readonly string[] = [], shares?: (deed: CaseDeed) => string): Told {
  const gap = mean[1] - mean[0], [before, after] = others.map(duration), causes = originTimes(origins, gap, names, duration, shares), without = goneWithout(origins, mean, names, duration, "they", shares);
  const where = reasons && names.length && !origins?.[0]?.gone ? reasonsText(reasons, names, duration) : "", who = names.length ? handsText(hands, names, true) : "";
  const those = where && onlyThoseText({ only }, duration), same = alike ? ` They are ${alike.all ? "" : "nearly "}the same as the ${alike.words}.` : "";
  if (without) return { head: [`${sinceWords(since)} `, { b: `${without[0]} ${group.name.words}` }, ` ${without[1]}`],
    rest: texts(who, ` The other cases take ${before === after ? `${after} as before` : `${after}, ${before} before`}.`, oddText(periods)), why: texts(who) };
  return { head: [`${sinceWords(since)} `, { b: group.name.words }, ended ? " that get to the end take " : " take ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"}` }, `: ${duration(mean[1])} on average, ${duration(mean[0])} before.${half === undefined ? "" : halfWords(half, duration)}`],
    rest: texts(same, where, those, causes, who, ` The other cases take ${before === after ? `${after} as before` : `${after}, ${before} before`}.`, oddText(periods)), why: texts(same, mainlyFrom(causes, where, origins, reasons, gap, (at) => reasons![at]) || who, those) };
}
