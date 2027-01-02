// Round LM-C274: the cases of one kind that are held up at a step when the log ends.
//
// A housing association's notices for the area East have waited for months since August, those of the others for twelve days. Hardly any of
// East's is served yet, so no finished wait says it: "Since Sep 2025 73% of the cases that come to “Notice requested” go on to “Notice
// served”, all before" was told instead, of cases that go on as soon as somebody sees to them. Of those that came to a step long enough
// ago to have gone on by now, how many are still there is held against the others that came there in the same time.
import { saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { kindColumns, NO_VALUE } from "./case-columns";
import { beyondLuck, errorsAmong } from "./chance";
import type { ComparisonText } from "./compare";
import type { LogChanges } from "./log-changes";
import { numberList, numbersOf, placeList } from "./number-list";
import type { OutcomeStandOut } from "./outcomes";
import type { LogCases } from "./over-time";
import type { PartChange } from "./part-changes";
import type { ShareChange } from "./share-changes";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { ascending, orderOf } from "./sorted";
import type { Standstill } from "./standstills";
import { stepPairSlices, type StepPair } from "./step-spans";

export interface HeldUp {
  step: number;
  label: string;
  value: string;
  /** The places of its cases that are held up there, those there longest first, and how long half of them have been at least (seconds). */
  ids: Int32Array;
  typical: number;
  /** How long cases with another value typically stay there. */
  usual: number;
  /** Of the cases that came to the step in that time and early enough: how many there are with the value and are still there, and of the others. */
  held: number;
  of: number;
  others: number;
  othersHeld: number;
}

/** Cases held up and cases beside them for it to be told, and the waits that say what is usual. */
const FEWEST = 8, FEWEST_OTHERS = 12, FEWEST_WAITS = 30;
/** The part of the waits that are over by then, and how many times as long as usual those held up have been there at least. */
const NEARLY_ALL = 0.9, FAR_LONGER = 2;
/** And of the value's own waits before then: with nearly all of them, those of its first slow weeks would count as usual. */
const OWN_MOST = 0.75;
/** Round SK: and how many times as long as half of its own needed before: invoices with "Net 60" are paid after 56 days, on a Thursday, and "116 cases … are still at “Invoice booked”, typically for 58.6 days now" stood first of all on a Wednesday. */
const OWN_LONGER = 1.25;
/** Round SF: the waits right before then that say what has become usual with it: since September tickets on the ledger wait 2.1 days, and "25 cases ... are still at “Assigned”, typically for 2.3 days now" stood first of all. */
const LATELY = 60;
/** The part of the value's cases that is held up, and how many times the others'. */
const HELD = 0.3, MORE_OFTEN = 3;
/** The part of its cases that came there before and are still there, at most. */
const LEFT_BEFORE = 0.1;
const MOST_TOLD = 2;
/** The part of them that wait for a step nobody does for it to be the same finding. */
const SAME_CASES = 0.8;

/** Round SV: of the cases with two steps, the part that has one of them first from which on the two go on side by side. */
const EITHER_WAY = 0.1;
/** Round SV: the part of the finished cases with a step that come to another one after it, for the others to be waiting for that. */
const ALWAYS = 0.9;
function* alwaysFollow(pairs: readonly StepPair[], { offsets, steps, ids }: LogCases["table"], running: Uint8Array): Slices<StepPair[]> {
  const cases = new Int32Array(pairs.length), came = new Int32Array(pairs.length);
  if (pairs.length) yield* inChunks(ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) if (!running[index]) {
    const own = steps.subarray(offsets[index], offsets[index + 1]);
    pairs.forEach(({ from, to }, pair) => { const at = own.indexOf(from); if (at >= 0) { cases[pair]++; if (own.indexOf(to, at) >= 0) came[pair]++; } });
  } });
  return pairs.filter((_, pair) => came[pair] >= ALWAYS * cases[pair]);
}
/** Of each of these steps, which others are often done before it: 1. A case that has come to one that is not has gone on without it. */
function* besideSlices({ offsets, steps, names, ids }: LogCases["table"], asked: ReadonlySet<number>): Slices<Map<number, Uint8Array>> {
  const count = names.length, found = new Map<number, Uint8Array>(), seen = new Int32Array(count);
  for (const to of asked) {
    const before = new Int32Array(count), both = new Int32Array(count);
    yield* inChunks(ids.length, (from, until) => { for (let index = from; index < until; index++) {
      const there = steps.subarray(offsets[index], offsets[index + 1]).indexOf(to);
      if (there < 0) continue;
      seen.fill(0);
      for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!seen[steps[place]]) { seen[steps[place]] = 1; both[steps[place]]++; if (place < offsets[index] + there) before[steps[place]]++; }
    } });
    found.set(to, Uint8Array.from(both, (cases, step) => Number(before[step] >= EITHER_WAY * cases && cases > 0)));
  }
  return found;
}

/** `running`: of a filter's cases as the whole log says it (casesInWholeSlices). */
export function* heldUpSlices({ table, running, end }: LogCases, measure: SpanMeasure): Slices<HeldUp[]> {
  const { offsets, steps, ends, names, ids } = table, size = ids.length, kinds = kindColumns(table.columns, table.people?.names ?? []).filter(({ tells }) => tells);
  if (!kinds.length) return [];
  // The step each unfinished case is at.
  const at = new Int32Array(size).fill(-1), standing = new Int32Array(names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index]) {
    let last = -1;
    for (let place = offsets[index]; place < offsets[index + 1]; place++) if (!Number.isNaN(ends[place]) && (last < 0 || ends[place] >= ends[last])) last = place;
    if (last >= 0 && ends[last] < end) { at[index] = last; standing[steps[last]]++; }
  } });
  const asked = names.map((_, step) => step).filter((step) => standing[step] >= FEWEST), row = new Int32Array(names.length).fill(-1);
  if (!asked.length) return [];
  asked.forEach((step, place) => { row[step] = place; });
  // Each time a case came to one of these steps, and how long it was until it went on (-1 while it has not).
  const pairs = yield* alwaysFollow(yield* stepPairSlices(table), table, running), waitsFor = asked.map((step) => pairs.filter(({ from }) => from === step).map(({ to }) => to));
  const meanwhile = yield* besideSlices(table, new Set(waitsFor.flat()));
  const came = asked.map(() => ({ cases: placeList(), when: numberList(), took: numberList() }));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let place = offsets[index]; place < offsets[index + 1]; place++) {
    const own = row[steps[place]];
    if (own < 0 || Number.isNaN(ends[place])) continue;
    let next = place + 1;
    while (next < offsets[index + 1] && Number.isNaN(ends[next])) next++;
    // Round SV: a title is searched while the flat is valued and the income looked at: it goes on when the title report is there, not with whatever else comes next.
    let waits = false;
    for (const to of waitsFor[own]) {
      let there = place + 1;
      while (there < offsets[index + 1] && (steps[there] !== to || Number.isNaN(ends[there]))) there++;
      if (there < offsets[index + 1]) { next = there; waits = false; break; }
      // Whatever went on meanwhile, it is still waited for; not where the case had it before, or has gone on without.
      waits ||= at[index] >= 0 && !steps.subarray(offsets[index], place).includes(to) && steps.subarray(place + 1, offsets[index + 1]).every((step) => meanwhile.get(to)![step] === 1);
    }
    if (waits) { came[own].cases.push(index); came[own].when.push(ends[place]); came[own].took.push(-1); continue; }
    // A case that is over there has nothing to go on to.
    if (next >= offsets[index + 1] && place !== at[index]) continue;
    came[own].cases.push(index); came[own].when.push(ends[place]); came[own].took.push(place === at[index] ? -1 : Math.max(0, ends[next] - ends[place]));
  } });
  const found: (HeldUp & { weight: number; errors: (errors: number) => boolean })[] = [];
  let looked = 0;
  for (const [place, step] of asked.entries()) {
    yield;
    const cases = came[place].cases.all(), when = came[place].when.all(), took = came[place].took.all(), visits = cases.length;
    // The finished waits, shortest first: a value's are left out of them for what is usual with the others. Round QG: by sorted.ts, each kind's values put in their order once: the page was at it for 1.4 s on 1.3 million events.
    const done = numbersOf(Int32Array, visits, (_, visit) => visit).filter((visit) => took[visit] >= 0), order = orderOf(numbersOf(Float64Array, done, (visit) => took[visit])), over = numbersOf(Int32Array, order, (at) => done[at]);
    for (const { label, values, of } of kinds) {
      yield;
      // The column's visits value by value, and how many of each value's are over.
      const ends = new Int32Array(values.length + 1), finished = new Int32Array(values.length);
      let filled = 0, valueOver: Int32Array | null = null;
      for (let visit = 0; visit < visits; visit++) { const own = of[cases[visit]]; if (own === NO_VALUE) continue; ends[own + 1]++; if (took[visit] >= 0) { finished[own]++; filled++; } }
      for (let value = 0; value < values.length; value++) ends[value + 1] += ends[value];
      const next = ends.slice(), sorted = new Uint32Array(ends[values.length]);
      for (let visit = 0; visit < visits; visit++) { const own = of[cases[visit]]; if (own !== NO_VALUE) sorted[next[own]++] = visit; }
      for (let value = 0; value < values.length; value++) {
        const mine = sorted.subarray(ends[value], ends[value + 1]), theirs = filled - finished[value];
        if (saysNothing(values[value]) || mine.length - finished[value] < FEWEST || theirs < FEWEST_WAITS) continue;
        yield;
        let usual = 0, nearly = 0;
        valueOver ??= numbersOf(Int32Array, over, (visit) => of[cases[visit]]);
        for (let at = 0, seen = 0, half = Math.ceil(0.5 * theirs), most = Math.ceil(NEARLY_ALL * theirs); at < over.length; at++) {
          const own = valueOver[at];
          if (own === value || own === NO_VALUE) continue;
          seen++;
          if (seen === half) usual = took[over[at]];
          if (seen === most) { nearly = took[over[at]]; break; }
        }
        const stand = mine.filter((visit) => took[visit] < 0).sort((a, b) => when[a] - when[b]), longer = (than: number) => stand.filter((visit) => end - when[visit] > than), sinceOf = (held: ArrayLike<number>) => when[held[Math.floor(0.1 * held.length)]];
        // Of the value's cases that came there since the first tenth of those held up did, and early enough to be held up by now: all, and those still there.
        const share = (since: number, until: number) => { let all = 0, stuck = 0; for (const visit of mine) if (when[visit] >= since && when[visit] < until) { all++; if (took[visit] < 0) stuck++; } return [all, stuck]; };
        let long = Math.max(nearly, FAR_LONGER * usual), held = longer(long);
        if (held.length < FEWEST) continue;
        let [all, stuck] = share(sinceOf(held), end - long);
        if (stuck < HELD * all) { looked++; continue; }
        // Longer than its own cases needed before, too: a kind that always waits longer there is told as that.
        const first = sinceOf(held), before = ascending(Float64Array.from(mine.filter((visit) => when[visit] < first && took[visit] >= 0), (visit) => took[visit])), most = (waits: Float64Array) => Math.max(waits[Math.ceil(OWN_MOST * waits.length) - 1] ?? 0, OWN_LONGER * (waits[Math.ceil(0.5 * waits.length) - 1] ?? 0)), lately = mine.filter((visit) => when[visit] < first && took[visit] >= 0).sort((a, b) => when[b] - when[a]).slice(0, LATELY);
        const own = Math.max(most(before), lately.length < FEWEST_WAITS ? 0 : most(ascending(Float64Array.from(lately, (visit) => took[visit]))));
        if (own > long) { long = own; held = longer(long); if (held.length < FEWEST) continue; [all, stuck] = share(sinceOf(held), end - long); }
        const since = sinceOf(held), until = end - long;
        // Round SG: of its waits right before then, how many were as long: with a quarter of them a few more by chance are nothing new.
        const slow = lately.length < FEWEST_WAITS ? 0 : lately.filter((visit) => took[visit] > long).length;
        let others = 0, othersHeld = 0, earlier = 0, left = 0;
        for (const visit of mine) if (when[visit] < since) { earlier++; if (took[visit] < 0) left++; }
        // Where they never went on from there, that is where they end; and so many more of them must be there than of those before.
        if (all < FEWEST || earlier < FEWEST || left > LEFT_BEFORE * earlier) continue;
        for (let visit = 0; visit < visits; visit++) { const kind = of[cases[visit]]; if (kind === value || kind === NO_VALUE || when[visit] < since || when[visit] >= until) continue; others++; if (took[visit] < 0) othersHeld++; }
        if (others < FEWEST_OTHERS) continue;
        looked++;
        if (stuck < HELD * all || stuck * others < MORE_OFTEN * othersHeld * all) continue;
        const waited = ascending(Float64Array.from(held, (visit) => measure(when[visit], end)));
        found.push({ step, label, value: values[value], ids: Int32Array.from(held, (visit) => cases[visit]), typical: waited[Math.ceil(0.5 * waited.length) - 1], usual: measure(end - usual, end), held: stuck, of: all, others, othersHeld,
          weight: held.length * (stuck / all - othersHeld / others), errors: (errors) => beyondLuck(stuck, all, othersHeld, others, errors) && beyondLuck(stuck, all, left, earlier, errors) && (!slow || beyondLuck(stuck, all, slow, lately.length, errors)) });
      }
    }
  }
  const errors = errorsAmong(looked), told: HeldUp[] = [], sure = found.filter(({ errors: beyond }) => beyond(errors));
  // Round SV: whose title report is not there are still at the search, whatever they did meanwhile: not at the looking at the flat as well.
  const sameWait = (item: HeldUp) => !waitsFor[row[item.step]].length && sure.some((other) => { const theirs = new Set(other.ids); return waitsFor[row[other.step]].length > 0 && item.ids.filter((index) => theirs.has(index)).length >= 0.5 * item.ids.length; });
  for (const { weight: _, errors: _errors, ...item } of sure.sort((a, b) => b.weight - a.weight)) if (told.length < MOST_TOLD && !sameWait(item) && !told.some(({ step }) => step === item.step)) told.push(item);
  return told;
}

/** "22 cases with Area “East” are still at “Notice requested”, typically for 47 days now: 88% of those that came to it in that time, 2% of the others, which typically go on after 12 days." */
export function heldUpSentence({ step, label, value, ids, typical, usual, held, of, others, othersHeld }: HeldUp, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  return [{ b: `${ids.length.toLocaleString("en-US")} cases` }, " with ", { b: `${label} “${value}”` }, ` are still at “${names[step]}”, typically for `, { b: duration(typical) }, ` now: ${held === of ? "all" : shareText(held, of)} of those that came to it in that time, ${othersHeld ? shareText(othersHeld, others) : "none"} of the others, which typically go on after ${duration(usual)}.`];
}
export const heldUpCases = ({ step, label, value }: HeldUp, names: readonly string[]): string => `cases with ${label} “${value}” that are still at “${names[step]}”`;

/** Without those a step nobody does any more for them is told of already (standstills.ts): "With Area “East”, “Notice served” has not been done since 22 Aug 2025: 64 cases wait where it usually comes next". */
export const heldUpBeside = (found: readonly HeldUp[], standstills: readonly Pick<Standstill, "still" | "ids">[]): readonly HeldUp[] => {
  const still = standstills.filter((item) => item.still).map(({ ids }) => new Set(ids));
  return !still.length ? found : found.filter(({ ids }) => !still.some((waiting) => ids.reduce((all, id) => all + Number(waiting.has(id)), 0) >= SAME_CASES * ids.length));
};

/** Without what comes of the value's cases less often only because so many of them are held up: "58% of the cases with Area “East” that come to “Plan broken” go on to “Notice served”, 100% of the others". */
export const withoutHeldOutcomes = (outcomes: readonly OutcomeStandOut[], found: readonly HeldUp[]): readonly OutcomeStandOut[] => !found.length ? outcomes : outcomes.filter((item) => {
  const { cases, held, others, othersHeld } = item.after ?? item, theirs = found.find(({ label, value }) => item.label === `${label} “${value}”`);
  if (!theirs || item.before !== undefined || held * others >= othersHeld * cases) return true;
  // At most so many of those it does not come of are the ones held up.
  const over = cases - Math.min(theirs.ids.length, cases - held);
  return over > 0 && othersHeld / others - held / over >= 0.5 * (othersHeld / others - held / cases);
});

/** Round TE: 314 quotes in Iberia wait for an answer, and 1,200 fewer got a reminder since September, as none are sent there any more: those that wait must be this part of what is missing. */
const MUCH_OF_IT = 0.5;
/** Without the changes that only say that fewer of them have gone on by now. */
export function withoutHeldUp<C extends LogChanges | null>(changes: C, found: readonly HeldUp[]): C {
  if (!changes || !found.length) return changes;
  const theirs = ({ deed, group, held, cases }: ShareChange) => held[1] * cases[0] < held[0] * cases[1] && found.some(({ step, value, ids }) => deed.kind === "next" && deed.after === step || deed.kind === "through" && group?.name.words.includes(`“${value}”`) && ids.length >= MUCH_OF_IT * (held[0] * cases[1] / cases[0] - held[1]));
  // Round LM-C297: nor are the cases quicker that have come no further: "cases with Site “B” take 36 days less" was said of those held up there.
  const cutShort = ({ group, mean, origins }: PartChange) => mean[1] < mean[0] && found.some(({ step, label, value }) => group.name.words.includes(`${label} “${value}”`) && origins?.some(({ deed, more }) => more && deed.kind === "ends" && deed.step === step));
  const stays = ({ deed, group, held, cases }: ShareChange) => deed.kind === "ends" && held[1] * cases[0] > held[0] * cases[1] && found.some(({ step, value }) => deed.step === step && (!group || group.name.words.includes(`“${value}”`)));
  return { ...changes, parts: changes.parts.filter((item) => !cutShort(item)), ...(changes.ends ? { ends: changes.ends.filter((item) => !stays(item)) } : {}), steps: changes.steps.filter((item) => !theirs(item)), ...(changes.onward ? { onward: changes.onward.filter((item) => !theirs(item)) } : {}) };
}
