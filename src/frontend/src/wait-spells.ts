// Round ST: months in which cases waited longer at one place than before and after.
//
// A laboratory's centrifuge broke in March: for a month every sample stood there for two hours, 35 minutes before and after. Cases take three hours or two days, by what
// is looked for in them, so the average of March was not far enough off for slow-spells.ts, and nothing on any page said that there had been such a month. Here the times
// cases spend at each place of the process are held against those of the months just before and just after, as their ranks (value-changes.ts says why); what is told is the
// middle one of each.
import type { SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import { waitsOf } from "./combined-causes";
import { meansDiffer } from "./compare";
import { FEWEST, TO_COME, UNFINISHED, type CasePeriods, type LogPart } from "./log-parts";
import { numbersOf } from "./number-list";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { SlowSpell } from "./slow-spells";
import { ascending } from "./sorted";
import { clearestRun, over, passes, runsOf, whenWords, type Figures, type Run, type Sums } from "./spells";
import { middleOf } from "./timing-overview";
import { farOver, leastTime, tells, timeNumbers, type CaseTime, type ValueChange } from "./value-changes";

/** Standard errors on each side at least, how far apart the average ranks (0 to 1) must be, and how many times as long the middle one. */
const ERRORS = 4.5, WIDE = 0.1, TIMES = 1.5;
/** Findings at most. */
const TOLD = 2;
/** So little of a part's spell may lie in the others for it to be that part's. */
const STILL = 0.3;

const apart = (errors: number) => (a: Figures, b: Figures) => Math.abs(a.mean - b.mean) >= WIDE && meansDiffer(a.sum, a.square, a.cases, b.sum, b.square, b.cases, errors);

/** Round SY: up to this part of a period's cases may still be open for it to show that the waits are as before again: as many of these as usually come there are counted as one of the slowest. */
const STILL_OPEN = 0.5;

/** Round TA: the part of the cases with both steps that go straight from the one to the other, above which these stand for all; and how many times as much longer the others must make it. */
const NEARLY_ALL = 0.9, MORE = 1.1;

interface Found { one: number; part: LogPart | null; run: Run; /** Round SY: the change it is told instead of. */ instead?: ValueChange; }

/**
 * The times between steps that were longer (or shorter) for some months, in all cases or in a part of them, the clearest first; with what each case spent there, NaN where it did not come.
 * Round SY: `changes`, waits found to be longer since some month: one that is as before again by the end of the log is told of those months (`instead` of it). One fire officer took 17 days in July and August, six
 * before and since, and "since July 12.7 days" was told, as the last two months hold some cases that are still with them.
 */
export function* waitSpellSlices(cases: Pick<LogCases, "table" | "running"> & Partial<Pick<LogCases, "later">>, parts: readonly LogPart[], when: CasePeriods, measure: SpanMeasure, changes: readonly ValueChange[] = []): Slices<{ spell: SlowSpell; spent: Float64Array; instead?: ValueChange }[]> {
  const { periods, of } = when;
  // Of days and hours the weekend and the night would be told.
  if (!passes(periods)) return [];
  const { values, until, which, numbers, ranks, open, yet, odds } = yield* timeNumbers(cases, measure), size = of.length, count = periods.length, wide = values.length;
  if (!wide) return [];
  interface Tally { timed: Float64Array; sums: Float64Array; squares: Float64Array; open: Float64Array; all: Float64Array; }
  function* tally(members: Int32Array | null): Slices<Tally> {
    const cells = wide * count, to: Tally = { timed: new Float64Array(cells), sums: new Float64Array(cells), squares: new Float64Array(cells), open: new Float64Array(cells), all: new Float64Array(count) };
    yield* inChunks(members?.length ?? size, (from, last) => { for (let place = from; place < last; place++) {
      const index = members ? members[place] : place, at = of[index];
      if (at < 0) continue;
      to.all[at]++;
      for (let next = until[index]; next < until[index + 1]; next++) { const cell = which[next] * count + at; to.timed[cell]++; to.sums[cell] += ranks[next]; to.squares[cell] += ranks[next] * ranks[next]; }
      if (open && yet) for (let next = open[index]; next < open[index + 1]; next++) { const chance = odds ? odds[next] : NaN; if (Number.isNaN(chance) || chance >= TO_COME) to.open[yet[next] * count + at]++; }
    } });
    return to;
  }
  const row = (from: Tally, one: number): Sums => { const [start, end] = [one * count, (one + 1) * count]; return { timed: from.timed.subarray(start, end), sums: from.sums.subarray(start, end), squares: from.squares.subarray(start, end) }; };
  const without = (all: Sums, own: Sums): Sums => { const less = (key: keyof Sums) => numbersOf(Float64Array, all[key], (value, at) => value - own[key][at]); return { timed: less("timed"), sums: less("sums"), squares: less("squares") }; };
  const usableOf = (from: Tally, one: number) => periods.map((_, at) => at).filter((at) => from.timed[one * count + at] > 0 && from.open[one * count + at] < UNFINISHED * from.all[at]);
  const gapOf = (own: Sums, { within, around }: Run) => over(own, within).mean - over(own, around).mean;
  const middleTimes = (one: number, members: Int32Array | null, sides: readonly (readonly number[])[], left?: Uint8Array, /** Round TA: these times of each case instead. */ waited?: Float64Array | null): number[] => {
    const side = new Int16Array(count).fill(-1), lists: number[][] = sides.map(() => []);
    sides.forEach((places, at) => { for (const place of places) side[place] = at; });
    for (let place = 0; place < (members?.length ?? size); place++) {
      const index = members ? members[place] : place, at = of[index] < 0 ? -1 : side[of[index]];
      if (at >= 0 && !left?.[index] && waited) { if (!Number.isNaN(waited[index])) lists[at].push(waited[index]); } else if (at >= 0 && !left?.[index]) for (let next = until[index]; next < until[index + 1]; next++) if (which[next] === one) lists[at].push(numbers[next]);
    }
    return lists.map((list) => list.length ? middleOf(ascending(list)) : NaN);
  };

  const whole = yield* tally(null), tries = runsOf(count) * wide, none = new Set<number>(), found: (Found & { weight: number })[] = [], least = leastTime(when), rows = values.map((_, one) => row(whole, one));
  const add = (one: number, part: LogPart | null, run: Run) => {
    const [around, within] = middleTimes(one, part?.cases ?? null, [run.around, run.within]), middle = [around, within] as const, far = Math.max(around, within) >= TIMES * Math.min(around, within);
    if (far && tells(values[one], middle) && (Math.abs(within - around) >= least || farOver(middle))) found.push({ one, part, run, weight: run.weight });
  };
  values.forEach((_, one) => { const run = clearestRun(rows[one], usableOf(whole, one), apart(Math.max(ERRORS, errorsAmong(tries))), none); if (run) add(one, null, run); });
  const errors = Math.max(ERRORS, errorsAmong(Math.max(1, tries * parts.length)));
  for (const part of parts) {
    const own = yield* tally(part.cases);
    for (let one = 0; one < wide; one++) {
      const mine = row(own, one), run = clearestRun(mine, usableOf(own, one), apart(errors), none);
      if (!run) continue;
      const rest = without(rows[one], mine);
      if (Math.min(over(rest, run.within).cases, over(rest, run.around).cases) >= FEWEST && Math.sign(run.mean[1] - run.mean[0]) * gapOf(rest, run) <= STILL * Math.abs(run.mean[1] - run.mean[0])) add(one, part, run);
    }
    yield;
  }
  found.sort((a, b) => b.weight - a.weight);
  const passed: Found[] = [];
  for (const change of changes) {
    const { value, group, median } = change, one = value.kind === "time" ? values.findIndex((own) => own.kind === "time" && own.from === value.from && own.to === value.to) : -1, part = group && parts.find((own) => own.group.name.words === group.name.words);
    if (one < 0 || part === undefined || median[1] <= median[0]) continue;
    const own = part ? yield* tally(part.cases) : whole, { timed, sums, squares } = row(own, one), before = (of: ArrayLike<number>) => { let sum = 0; for (let at = 0; at < change.at; at++) sum += of[at]; return sum; }, come = before(timed) / Math.max(1, before(own.all)), still = own.open.subarray(one * count, (one + 1) * count), slowest = Math.max(...periods.map((_, at) => timed[at] >= FEWEST ? sums[at] / timed[at] : 0));
    const filled: Sums = { timed: Array.from(timed, (own, at) => own + come * still[at]), sums: Array.from(sums, (own, at) => own + come * slowest * still[at]), squares: Array.from(squares, (own, at) => own + come * slowest * slowest * still[at]) };
    const run = clearestRun(filled, periods.map((_, at) => at).filter((at) => timed[at] > 0 && still[at] < STILL_OPEN * own.all[at]), apart(ERRORS), none, FEWEST, 1);
    if (!run || run.mean[1] < run.mean[0] || Math.abs(run.within[0] - (change.started?.at ?? change.at)) > 1) continue;
    const [usual, after] = [run.around.filter((at) => at < run.within[0]), run.around.filter((at) => at > run.within[0])].map((side) => over(filled, side).mean);
    if (after - usual <= STILL * (run.mean[1] - usual)) passed.push({ one, part, run, instead: change });
  }
  const told: Found[] = [], meet = (a: Run, b: Run) => a.within.some((at) => b.within.includes(at));
  for (const item of found) {
    // One month's trouble is told once, at the place where it shows most; and that all waited longer there is a part's where the others did not.
    if (told.length < TOLD && ![...passed, ...told].some((other) => meet(other.run, item.run) && (other.one === item.one || next(values[other.one] as CaseTime, values[item.one] as CaseTime)))) told.push(item.part ? item : found.find((other) => other.part && other.one === item.one && meet(other.run, item.run)) ?? item);
  }
  const out: { spell: SlowSpell; spent: Float64Array; instead?: ValueChange }[] = [];
  for (const { one, part, run: { within, around }, instead } of [...passed, ...told]) {
    const value = values[one] as CaseTime, members = part?.cases ?? null, inside = new Set(within), spent = new Float64Array(size).fill(NaN), behind: number[] = [], timed = [0, 0], left = part && new Uint8Array(size);
    if (left) for (const index of part.cases) left[index] = 1;
    yield* inChunks(size, (from, last) => { for (let index = from; index < last; index++) for (let next = until[index]; next < until[index + 1]; next++) if (which[next] === one) spent[index] = numbers[next]; });
    const beside = new Set(around);
    // Round TA: in a storm ships lay off the port for so long that the papers were in before they were unloaded, so that the fewest of those that waited longest went straight from “Vessel arrived” to
    // “Unloaded”: "typically spent 11 hours", where a container came ashore after 25. Then the whole time from the one to the other counts, whatever was done meanwhile.
    const waited = value.from === null ? null : yield* anyWay(value.from, value.to);
    if (waited) spent.set(waited);
    for (let index = 0; index < size; index++) if (!Number.isNaN(spent[index]) && (!left || left[index])) { if (inside.has(of[index])) { behind.push(index); timed[1]++; } else if (beside.has(of[index])) timed[0]++; }
    const mean = middleTimes(one, members, [around, within], undefined, waited) as [number, number], each = middleTimes(one, members, periods.map((_, at) => [at]), undefined, waited), counted = new Set(usableOf(members ? yield* tally(members) : whole, one));
    const held = numbersOf(Int32Array, count, () => 0);
    for (let index = 0; index < size; index++) if (of[index] >= 0 && !Number.isNaN(spent[index]) && (!left || left[index])) held[of[index]]++;
    out.push({ spent, ...(instead ? { instead } : {}), spell: {
      group: part?.group ?? null, when: whenWords(within, periods), from: periods[within[0]].from!, cases: [timed[0], timed[1]], mean, others: left && middleTimes(one, null, [around, within], left, waited) as [number, number], wait: value, reasons: [{ ...value, gap: mean[1] - mean[0] }],
      periods: periods.map(({ name }, at) => ({ name: name.short, cases: held[at], mean: each[at], usable: counted.has(at), within: inside.has(at) })), behind: Int32Array.from(behind), within, around,
    } });
    /** How long each case took from the one step to the other, where many do something else meanwhile and the months are further apart so; else null. */
    function* anyWay(from: number, to: number): Slices<Float64Array | null> {
      const all = waitsOf(cases.table, from, to, measure, true);
      yield;
      let straight = 0, both = 0;
      for (let index = 0; index < size; index++) if (!Number.isNaN(all[index]) && (!left || left[index])) { both++; if (!Number.isNaN(spent[index])) straight++; }
      if (straight >= NEARLY_ALL * both) return null;
      const [[usual, then], [usualAll, thenAll]] = [null, all].map((waited) => middleTimes(one, members, [around, within], undefined, waited));
      return then > usual && thenAll * usual >= MORE * then * usualAll ? all : null;
    }
  }
  return out;
}

const next = (a: CaseTime, b: CaseTime) => [b.from, b.to].some((step) => step !== null && (step === a.from || step === a.to));
