// Round LM-C102: which cases take longer than they did.
//
// "Since October cases take a day longer" is where the search begins, not where it ends: it is one team's, one product's
// or one customer's, and where that part is small the log as a whole shows nothing at all. Each part of the log is looked
// at by itself here, beside all the other cases in the same time: what slowed them all down is no part's own.
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices, everyGroup, partGroupingSlices, startGrouping, type CaseGroup, type Grouping } from "./case-groups";
import { RUNNING } from "./case-target";
import type { ComparisonText, GroupName } from "./compare";
import { changePoint } from "./group-overview";
import type { LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export interface PartChange {
  group: CaseGroup;
  /** The first period of the slower (or quicker) ones. */
  since: GroupName;
  /** Its cases before and from then on, and their average durations; and those of all other cases. */
  cases: readonly [number, number];
  mean: readonly [number, number];
  others: readonly [number, number];
}

/** Cases on each side of a change, at least; parts looked at of each column; standard errors (hundreds of parts are looked at). */
const FEWEST = 30, PARTS = 12, ERRORS = 4.5;
/** A part told, and a period left out as its cases still run. */
const TOLD = 3, UNFINISHED = 0.1;

interface Sums { timed: number[]; sums: number[]; squares: number[]; still: number[]; all: number[]; }

/** The parts of the log whose cases take longer or shorter since some period while the others do not, the clearest first. */
export function* partChangeSlices({ table, running }: Pick<LogCases, "table" | "running">, groupings: readonly Grouping[], clock: LogClock, measure: SpanMeasure): Slices<PartChange[]> {
  const spans = yield* caseSpanSlices(table, measure), grouping = startGrouping(spans, clock, null), periods = grouping ? everyGroup(grouping) : [], size = table.ids.length;
  if (periods.length < 4 || size < 4 * FEWEST) return [];
  const periodOf = new Int16Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!Number.isNaN(spans.seconds[index])) periodOf[index] = periods.findIndex((period) => period.holds(index)); });
  const told = new Uint8Array(size), empty = (): Sums => ({ timed: periods.map(() => 0), sums: periods.map(() => 0), squares: periods.map(() => 0), still: periods.map(() => 0), all: periods.map(() => 0) });
  const add = (to: Sums, index: number) => {
    const at = periodOf[index], seconds = spans.seconds[index];
    to.all[at]++; to.timed[at]++; to.sums[at] += seconds; to.squares[at] += seconds * seconds;
    if (running[index] === RUNNING) to.still[at]++;
  };
  let parts = groupings.flatMap(({ groups }) => [...groups].filter((group) => (group.cases ?? size) >= 2 * FEWEST).sort((a, b) => (b.cases ?? 0) - (a.cases ?? 0)).slice(0, PARTS));
  const found: PartChange[] = [];
  while (found.length < TOLD && parts.length) {
    let best: { change: PartChange; weight: number } | null = null;
    const again: CaseGroup[] = [];
    for (const group of parts) {
      const own = empty(), rest = empty();
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (periodOf[index] >= 0 && !told[index]) add(group.holds(index) ? own : rest, index); });
      // Periods whose cases have not all finished read short.
      const usable = periods.map((_, at) => at).filter((at) => own.still[at] < UNFINISHED * Math.max(1, own.all[at]) && rest.still[at] < UNFINISHED * Math.max(1, rest.all[at]) && own.timed[at] + rest.timed[at] > 0);
      const pick = (values: readonly number[]) => usable.map((at) => values[at]), split = changePoint(pick(own.timed), pick(own.sums), pick(own.squares), ERRORS);
      if (!split || Math.min(...split.cases) < FEWEST) continue;
      again.push(group);
      const sides = (values: readonly number[]) => { const all = pick(values), sum = (part: readonly number[]) => part.reduce((total, value) => total + value, 0); return [sum(all.slice(0, split.at)), sum(all.slice(split.at))] as const; };
      const spread = (held: Sums) => { const cases = sides(held.timed), sums = sides(held.sums), squares = sides(held.squares); return [0, 1].reduce((total, side) => total + Math.max(0, squares[side] / cases[side] - (sums[side] / cases[side]) ** 2) / cases[side], 0); };
      const cases = sides(rest.timed), sums = sides(rest.sums), others = [sums[0] / cases[0], sums[1] / cases[1]] as const;
      if (Math.min(...cases) < FEWEST) continue;
      const gap = split.mean[1] - split.mean[0], beside = others[1] - others[0], weight = Math.abs(gap - beside) / Math.sqrt(spread(own) + spread(rest));
      // The others changed less than half as much, and by less beyond chance.
      if (Math.sign(gap) * beside >= 0.5 * Math.abs(gap) || weight < ERRORS) continue;
      if (!best || weight > best.weight) best = { change: { group, since: periods[usable[split.at]].name, cases: split.cases, mean: split.mean, others }, weight };
    }
    if (!best) break;
    const { change } = best;
    found.push(change);
    // What the others have in common with it is no news: the next is looked for among the cases left.
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (change.group.holds(index)) told[index] = 1; });
    parts = again.filter((group) => group !== change.group);
  }
  return found;
}

/** The same, of every part of a log: its columns' values, the steps cases go through and the people who work on them. */
export function* partChangesOfLogSlices(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure): Slices<PartChange[]> {
  return yield* partChangeSlices(cases, yield* partGroupingSlices(traces, cases.table, breakdowns), clock, measure);
}

/** "Since Oct 2025 cases with Team “Network” take 2.1 days longer: 6 days on average, 3.9 days before. The other cases take 3.8 days, 3.7 days before." */
export function partChangeSentence({ group, since, mean, others }: PartChange, duration: (seconds: number) => string): ComparisonText[] {
  const gap = mean[1] - mean[0], [before, after] = others.map(duration);
  return [`Since ${since.since ?? since.short} `, { b: group.name.words }, " take ", { b: `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "shorter"}` }, `: ${duration(mean[1])} on average, ${duration(mean[0])} before. The other cases take ${before === after ? `${after} as before` : `${after}, ${before} before`}.`];
}
