// Round LM-C282: what comes of a step done shortly before a date the case names, and steps that wait for that day.
//
// Refunds asked for a day before the performance are refused in 71%, 8% of those asked earlier; places a nursery offers less than a month before
// the wished start are declined four times as often. Far-ahead.ts counts the days from a case's first step alone, so of either was said nothing,
// or that it goes by the day of registration. Counted here are the days left at each later step.
//
// And tickets are scanned on the evening of the performance: "Of the time cases take, 44% goes by waiting for Gate 1 (typically 28.9 days each time)"
// said that a gate keeps people waiting for a month. They wait for the day they booked, which is told instead.
import { stepsNamedLike, type SpanMeasure } from "./attribute-breakdown";
import { type CaseColumn, kindColumns, NO_VALUE } from "./case-columns";
import type { CaseDate } from "./case-dates";
import { beyondLuck, errorsAmong, fewestOf } from "./chance";
import type { ComparisonText } from "./compare";
import { staysWithin, type FarAhead } from "./far-ahead";
import type { FlatCases } from "./flat-cases";
import { clockOffset, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { everyWords, rhythmSlices } from "./rhythm";
import { shareText } from "./share-words";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";

export interface ShortBefore {
  label: string;
  /** The step the days are counted from, and how many are left at most. */
  gate: number;
  days: number;
  /** The step more of them go on to. */
  step: number;
  /** Round LM-C287: or what a column says came of them, in place of a step. */
  said?: { column: string; value: string };
  held: number;
  cases: number;
  othersHeld: number;
  others: number;
  /** Places of the cases that come to the step that late, with or without what follows. */
  ids: Int32Array;
}
export interface ItsDay {
  step: number;
  label: string;
  /** How long cases typically wait for it (seconds), and its part of all time between steps. */
  typical: number;
  share: number;
  /** Round RX: it comes on a rhythm (rhythm.ts) and not on a day the case names: so many seconds apart, so often a case. */
  every?: { apart: number; times: number };
  /** Round TA: it comes not on the day but so many days before it, from the fewest to the most, in so many of the cases that were there in time; `also`: and as many others earlier. */
  before?: DaysBefore & { also?: DaysBefore; of: number };
}
interface DaysBefore { days: readonly [fewest: number, most: number]; held: number; }

const DAY = 86_400_000;
/** The numbers of days left looked at. */
const LEFT = [1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90] as const;
/** How far apart both sides are, and how many times as often. */
const GAP = 0.15, TIMES = 2;
/** The part of the cases that come to a step, with a date, whose date must still lie ahead of it; and the part that begin with a step for it to be the first one, which far-ahead.ts is about. */
const AHEAD = 0.6, FIRST = 0.9;
const MOST_STEPS = 40, MOST_TOLD = 2, LOOKED_AT = 3;
/** Round RX: the part of a round that typically goes by before the step that begins the next one. */
const OF_A_ROUND = 0.1;
/** The part of a step's times on the day of the date for it to be done for that day; of the cases with a date, those that must not (or not yet) have come to it, and how many, for the date to be known before; the part of all time that goes by waiting for it. */
const ON_THE_DAY = 0.9, WITHOUT = 0.02, FEWEST_WITHOUT = 12, HOLDS = 0.05;

/** Round TA: days looked at before (and after) the date; the longest such time before it; the part of the cases in the first, in both, and in the second of two; how many cases at least. */
const FAR = 400, A_RUN = 7, IN_ONE = 0.5, IN_BOTH = 0.85, IN_OTHER = 0.05, FEWEST_BEFORE = 100;
/** How many times as far apart as their days before the date the steps before it must be from it, and the waits for it from each other: else it only comes a while after the step before it. */
const SPREAD = 1.5;

const dayOf = (clock: LogClock, time: number) => Math.floor((time + 60_000 * clockOffset(clock, time)) / DAY);

const itsDays = sharedSlices<ItsDay[]>();
/** The steps cases wait for as they are done on the day the case names, the one most time goes by for first. */
export const itsDaySlices = (table: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<ItsDay[]> => itsDays(table, [clock, measure], () => readItsDays(table, clock, measure));

function* readItsDays({ dates, names, offsets, steps, ends, ids }: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<ItsDay[]> {
  const size = ids.length, width = names.length, found = new Map<number, string>(), runs = new Map<number, NonNullable<ItsDay["before"]>>(), seen = new Int32Array(width).fill(-1), every = new Map<number, { apart: number; times: number }>();
  for (const { label, at } of dates?.values() ?? []) {
    const on = new Int32Array(width), come = new Int32Array(width);
    let dated = 0;
    seen.fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (Number.isNaN(at[index])) continue;
      dated++;
      const day = dayOf(clock, at[index]);
      for (let event = offsets[index]; event < offsets[index + 1]; event++) if (seen[steps[event]] !== index && !Number.isNaN(ends[event])) { seen[steps[event]] = index; come[steps[event]]++; if (dayOf(clock, ends[event]) === day) on[steps[event]]++; }
    } });
    for (let step = 0; step < width; step++) {
      // A column with the day something was done is no day waited for: every case that has one has the step.
      if (!found.has(step) && come[step] >= fewestOf(size) && on[step] >= ON_THE_DAY * come[step] && dated - come[step] >= Math.max(FEWEST_WITHOUT, WITHOUT * dated)) found.set(step, label);
    }
    for (const [step, run] of yield* shortBefore(at, dated, come, (step) => found.has(step))) { found.set(step, label); runs.set(step, run); }
  }
  for (const { step, ...rhythm } of yield* rhythmSlices({ names, offsets, steps, ends })) if (!found.has(step)) { found.set(step, everyWords(rhythm)); every.set(step, { apart: rhythm.apart, times: rhythm.times }); }
  if (!found.size) return [];
  const waits = new Map([...found.keys()].map((step) => [step, [] as number[]]));
  let all = 0;
  seen.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let last = NaN;
    for (let event = offsets[index]; event < offsets[index + 1]; event++) {
      if (Number.isNaN(ends[event])) continue;
      if (ends[event] >= last) { const waited = measure(last, ends[event]); all += waited; if (seen[steps[event]] !== index || every.has(steps[event])) waits.get(steps[event])?.push(waited); }
      seen[steps[event]] = index; last = ends[event];
    }
  } });
  return [...waits].flatMap(([step, own]): ItsDay[] => {
    const sorted = ascending(own), typical = sorted[Math.ceil(0.5 * sorted.length) - 1] ?? 0, share = all ? sorted.reduce((sum, wait) => sum + wait, 0) / all : 0;
    // Waited for is what comes days later: who comes on the same day has not waited.
    const rhythm = every.get(step), before = runs.get(step);
    return share >= HOLDS && typical >= (rhythm ? OF_A_ROUND * rhythm.apart : DAY / 1000) ? [{ step, label: found.get(step)!, typical, share, ...(rhythm ? { every: rhythm } : {}), ...(before ? { before } : {}) }] : [];
  }).sort((a, b) => b.share - a.share);

  /**
   * Round TA: an invoice is paid in the last run before it is due, whenever it was booked. "“Im Zahllauf vorgeschlagen” is done on Tuesdays and Fridays only: cases typically wait 10.8 days for it" and
   * "67% goes by waiting for SAP" named whoever had nothing to do with it, and invoices booked late read as quicker. It shows in that the days left at the step are the same few whatever they were at the step before it.
   */
  function* shortBefore(at: Float64Array, dated: number, come: Int32Array, known: (step: number) => boolean): Slices<[number, NonNullable<ItsDay["before"]>][]> {
    const asked = names.map((_, step) => step).filter((step) => !known(step) && come[step] >= Math.max(FEWEST_BEFORE, fewestOf(size)) && dated - come[step] >= Math.max(FEWEST_WITHOUT, WITHOUT * dated)), place = new Int32Array(width).fill(-1);
    if (!asked.length) return [];
    asked.forEach((step, nth) => { place[step] = nth; });
    // Of each step by the days left at it: by those left at the step before it (0: on the day or after it).
    const wide = FAR + 1, left = asked.map(() => new Int32Array(wide * wide));
    seen.fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (Number.isNaN(at[index])) continue;
      const day = dayOf(clock, at[index]);
      let last = NaN;
      for (let event = offsets[index]; event < offsets[index + 1]; event++) {
        const time = ends[event], step = steps[event];
        if (Number.isNaN(time)) continue;
        const now = dayOf(clock, time);
        if (place[step] >= 0 && seen[step] !== index && !Number.isNaN(last)) { const until = Math.max(-1, Math.min(FAR - 1, day - now)) + 1; left[place[step]][Math.max(until, Math.min(FAR, day - last + 1)) * wide + until]++; }
        seen[step] = index; last = now;
      }
    } });
    return asked.flatMap((step, nth): [number, NonNullable<ItsDay["before"]>][] => {
      const counts = left[nth], own = new Int32Array(wide), sum = (list: Int32Array) => list.reduce((total, one) => total + one, 0);
      for (let cell = 0; cell < counts.length; cell++) own[cell % wide] += counts[cell];
      // Only what was there before those days began had to wait for them.
      const most = fullestRun(own, null);
      if (!most) return [];
      own.fill(0);
      for (let before = most[1] + 1; before < wide; before++) for (let until = 0; until < wide; until++) own[until] += counts[before * wide + until];
      const of = sum(own), first = fullestRun(own, null), heldIn = ([from, to]: readonly [number, number]) => sum(own.subarray(from, to + 1));
      if (!first || of < Math.max(FEWEST_BEFORE, 0.25 * come[step])) return [];
      const held = heldIn(first), other = held < IN_BOTH * of ? fullestRun(own, first) : null, also = other ? heldIn(other) : 0;
      if (held < IN_ONE * of || held + also < IN_BOTH * of || other && also < IN_OTHER * of) return [];
      // How far apart the cases in the first are at the step before it, and how long they waited.
      const before = new Int32Array(wide), waited = new Int32Array(wide);
      for (let then = most[1] + 1; then < wide; then++) for (let until = first[0]; until <= first[1]; until++) { const some = counts[then * wide + until]; before[then] += some; waited[then - until] += some; }
      const apart = 1 + first[1] - first[0];
      if (spreadOf(before) < SPREAD * apart || spreadOf(waited) < SPREAD * apart) return [];
      const days = ([from, to]: readonly [number, number]) => [from - 1, to - 1] as const;
      return [[step, { days: days(first), held, of, ...(other ? { also: { days: days(other), held: also } } : {}) }]];
    });
  }
}

/** The days in a row, a week of them at most, that hold most, beside those named already; without the ones at either end that hardly hold any. */
function fullestRun(counts: Int32Array, beside: readonly [number, number] | null): readonly [number, number] | null {
  let best: [number, number] | null = null, most = 0;
  // The first place is what came too late, the last whatever lies further ahead.
  for (let from = 1; from + A_RUN < counts.length; from++) {
    if (beside && from <= beside[1] && from + A_RUN > beside[0]) continue;
    let held = 0;
    for (let at = from; at < from + A_RUN; at++) held += counts[at];
    if (held > most) { most = held; best = [from, from + A_RUN - 1]; }
  }
  if (!best) return null;
  while (best[0] < best[1] && counts[best[0]] < HARDLY * most) best[0]++;
  while (best[1] > best[0] && counts[best[1]] < HARDLY * most) best[1]--;
  return best;
}
const HARDLY = 0.02;
/** How far apart four in five of them lie. */
function spreadOf(counts: Int32Array): number {
  const all = counts.reduce((total, one) => total + one, 0), at = (part: number) => { let sum = 0; for (let place = 0; place < counts.length; place++) if ((sum += counts[place]) >= part * all) return place; return 0; };
  return at(0.9) - at(0.1);
}

/** Round TA: the steps that come so many days before a day the case names. */
export const beforeTheirDay = (items: readonly ItsDay[] | null | undefined): number[] => (items ?? []).flatMap(({ step, before }) => before ? [step] : []);

/** What cases wait for there: "the “Performance date”", "the next “Invoice sent” (it comes every month)". */
export const itsDayWords = ({ step, label, every }: ItsDay, names: readonly string[]): string => every ? `the next “${names[step]}” (it comes ${label})` : `the “${label}”`;
/** Round RX: the names of the steps that come on a rhythm: the time up to them is no wait (asked-after.ts, step-stays.ts). */
export const onRhythm = (items: readonly ItsDay[] | null | undefined, names: readonly string[]): string[] => (items ?? []).flatMap(({ step, every }) => every ? [names[step]] : []);
/** "The time up to “Invoice sent”, which comes every month, is no wait and left out here." */
export function rhythmNote(items: readonly ItsDay[] | null | undefined, names: readonly string[]): string | null {
  const own = (items ?? []).filter(({ every }) => every);
  return own.length ? `The time up to ${own.map(({ step, label }) => `“${names[step]}”, which comes ${label},`).join(" and ")} is no wait and left out here.` : null;
}

/** "“Tickets scanned” waits for the “Performance date” of each case: typically 28.8 days, 88% of all the time between steps." */
export const itsDaySentence = ({ step, label, typical, share, every, before }: ItsDay, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] => before
  ? [{ b: `“${names[step]}” waits for the “${label}”` }, " of each case: typically ", { b: duration(typical) }, `, ${shareText(share, 1)} of all the time between steps. It comes ${beforeWords(before.days, " that day")} in ${shareText(before.held, before.of)} of the cases${before.also ? ` and ${beforeWords(before.also.days)} in ${shareText(before.also.held, before.of)}` : ""}.`]
  : every
  ? [{ b: `“${names[step]}” comes ${label}` }, " in each case: the time up to it, typically ", { b: duration(typical) }, ` and ${shareText(share, 1)} of all the time between steps, is no wait.`]
  : [{ b: `“${names[step]}” waits for the “${label}”` }, " of each case: typically ", { b: duration(typical) }, `, ${shareText(share, 1)} of all the time between steps.`];

/** "2 to 6 days before that day", "on that day or up to 3 days before". */
const beforeWords = ([fewest, most]: readonly [number, number], day = ""): string => !fewest ? most ? `on that day or up to ${most} ${most === 1 ? "day" : "days"} before` : "on that day" : `${fewest === most ? "" : `${fewest} to `}${most} ${most === 1 ? "day" : "days"} before${day}`;

/** `told`: what is told of the days from a case's first step on. */
export function* shortBeforeSlices({ table, running, later }: LogCases, clock: LogClock, told: readonly FarAhead[] = [], /** Steps that stand for what a column says (said-outcomes.ts). */ said?: ReadonlyMap<number, NonNullable<ShortBefore["said"]>>): Slices<ShortBefore[]> {
  const { dates, names, offsets, steps, ends } = table, size = table.ids.length, width = names.length, found: (ShortBefore & { weight: number })[] = [];
  if (!dates?.size) return [];
  const come = new Int32Array(width), first = new Int32Array(width), last = new Int32Array(width).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event < offsets[index + 1]; event++) { const step = steps[event]; if (event === offsets[index]) first[step]++; if (last[step] !== index) { last[step] = index; come[step]++; } } });
  const fewest = fewestOf(size), gates = names.map((_, step) => step).filter((step) => come[step] >= 2 * fewest && first[step] < FIRST * come[step]).sort((a, b) => come[b] - come[a]).slice(0, MOST_STEPS);
  if (!gates.length) return [];
  const gateOf = new Int32Array(width).fill(-1), kinds = kindColumns(table.columns, table.people?.names ?? []).filter(({ tells }) => tells), wide = LEFT.length + 1;
  gates.forEach((step, at) => { gateOf[step] = at; });
  let looked = 0;
  for (const date of dates.values()) {
    const { label, at } = date, over = (index: number) => !Number.isNaN(at[index]) && !running[index] && !((later?.[index] ?? 0) >= 0.5), like = stepsNamedLike(label, names), onIt = stepsOnIt(table, date, clock);
    // By the days left at each gate (the last place: more than any looked at): the cases, and those that go on to each step.
    const cases = new Int32Array(gates.length * wide), went = new Int32Array(gates.length * wide * width), dated = new Int32Array(gates.length), ahead = new Int32Array(gates.length), mark = new Int32Array(width).fill(-1), row = new Int32Array(width);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (!over(index)) continue;
      const day = dayOf(clock, at[index]);
      // From the end on: what follows on each step's first time is what was met by then.
      const after: number[] = [];
      mark.fill(-1); row.fill(0);
      const begin = offsets[index], end = offsets[index + 1];
      for (let event = begin; event < end; event++) if (mark[steps[event]] < 0) mark[steps[event]] = event;
      for (let event = end - 1; event > begin; event--) {
        const step = steps[event], gate = gateOf[step];
        if (gate >= 0 && mark[step] === event && !Number.isNaN(ends[event])) {
          dated[gate]++;
          const left = day - dayOf(clock, ends[event]);
          if (left >= 0) {
            ahead[gate]++;
            let place = 0;
            while (place < LEFT.length && left >= LEFT[place]) place++;
            const cell = gate * wide + place;
            cases[cell]++;
            for (const other of after) if (other !== step) went[cell * width + other]++;
          }
        }
        if (!row[step]) { row[step] = 1; after.push(step); }
      }
    } });
    const best: (ShortBefore & { weight: number })[] = [];
    for (const [gate, step] of gates.entries()) {
      if (ahead[gate] < AHEAD * dated[gate] || ahead[gate] < 2 * fewest || onIt[step]) continue;
      yield;
      const known = ahead[gate];
      for (let next = 0; next < width; next++) {
        // A reminder sent three days before is not sent to who comes the day before: of the step the date is for nothing follows from the days left.
        if (next === step || onIt[next]) continue;
        let all = 0;
        for (let place = 0; place < wide; place++) all += went[(gate * wide + place) * width + next];
        if (like?.[next] && 2 * all > known) continue;
        if (all < 12 || known - all < 12) continue;
        let within = 0, held = 0, top: (ShortBefore & { weight: number }) | null = null;
        for (const [place, days] of LEFT.entries()) {
          within += cases[gate * wide + place]; held += went[(gate * wide + place) * width + next];
          const others = known - within;
          if (within < fewest || others < fewest) continue;
          looked++;
          // Only what comes of it more often: with little time left less can follow anyway.
          const share = held / within, beside = (all - held) / others;
          if (share - beside < GAP || share < TIMES * beside) continue;
          const mean = all / known, weight = (share - beside) / Math.sqrt(mean * (1 - mean) * (1 / within + 1 / others));
          if (!top || weight > top.weight) top = { label, gate: step, days, step: next, held, cases: within, othersHeld: all - held, others, weight, ids: new Int32Array(0) };
        }
        if (top) best.push(top);
      }
    }
    for (const item of best.sort((a, b) => b.weight - a.weight).slice(0, LOOKED_AT)) {
      // The days left at the step, and what each case went on to, once more for the ones to be told.
      const left = new Int32Array(size).fill(-1), does = new Uint8Array(size);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        if (!over(index)) continue;
        let event = offsets[index] + 1;
        while (event < offsets[index + 1] && steps[event] !== item.gate) event++;
        if (event >= offsets[index + 1] || steps[offsets[index]] === item.gate || Number.isNaN(ends[event])) continue;
        left[index] = Math.max(-1, dayOf(clock, at[index]) - dayOf(clock, ends[event]));
        while (++event < offsets[index + 1]) if (steps[event] === item.step) does[index] = 1;
      } });
      const asked = { ...item, below: true };
      if (!kinds.every((column) => staysWithin(column, left, asked, does) && !partsThem(column, left, item.days))) continue;
      found.push({ ...item, ids: Int32Array.from(Array.from(left.keys()).filter((index) => left[index] >= 0 && left[index] < item.days)) });
    }
  }
  const errors = errorsAmong(looked), out: ShortBefore[] = [];
  for (const { weight: _, ...item } of found.sort((a, b) => b.weight - a.weight)) {
    if (out.length >= MOST_TOLD || out.some((other) => other.step === item.step || other.gate === item.gate && other.label === item.label) || !beyondLuck(item.held, item.cases, item.othersHeld, item.others, errors)) continue;
    // Whoever books late also asks late: that is told of the first step where it says as much.
    if (told.some((other) => other.label === item.label && other.step === item.step && !other.late && Math.abs(other.held / other.cases - other.othersHeld / other.others) >= item.held / item.cases - item.othersHeld / item.others)) continue;
    out.push(said?.has(item.step) ? { ...item, said: said.get(item.step)! } : item);
  }
  return out;
}

/**
 * Round TA: whether a column says of nearly every case on which side it is: bills that are paid for less are due after 14 days and not after 30, and "100% of the cases with “Bill entered” less than 21 days before
 * their “Due on” go on to “Paid less”, none of those where it comes earlier" said no more than which these are.
 */
function partsThem({ of, values }: CaseColumn, left: Int32Array, days: number): boolean {
  const sides = new Int32Array(2 * values.length);
  let all = 0, close = 0, stray = 0;
  for (let index = 0; index < left.length; index++) if (left[index] >= 0 && of[index] !== NO_VALUE) { const near = Number(left[index] < days); sides[2 * of[index] + near]++; all++; close += near; }
  for (let at = 0; at < sides.length; at += 2) stray += Math.min(sides[at], sides[at + 1]);
  return all >= OF_EACH * values.length && stray <= STRAY * Math.min(close, all - close);
}
/** How many cases a column's values must have on average to say anything of them, and the part of the smaller side that may be otherwise. */
const OF_EACH = 30, STRAY = 0.05;

/** Which steps are done on the day of the date in most of the cases that come to them. */
function stepsOnIt({ names, offsets, steps, ends, ids }: FlatCases, { at }: CaseDate, clock: LogClock): boolean[] {
  const on = new Int32Array(names.length), come = new Int32Array(names.length), stride = Math.max(1, Math.floor(ids.length / 2000));
  for (let index = 0; index < ids.length; index += stride) if (!Number.isNaN(at[index])) {
    const day = dayOf(clock, at[index]);
    for (let event = offsets[index]; event < offsets[index + 1]; event++) if (!Number.isNaN(ends[event])) { come[steps[event]]++; if (dayOf(clock, ends[event]) === day) on[steps[event]]++; }
  }
  return names.map((_, step) => on[step] > 0.5 * come[step]);
}

const daysWords = (days: number) => days === 1 ? "on the day itself of" : `less than ${days} days before`;
const whose = ({ gate, days, label }: ShortBefore, names: readonly string[]) => `“${names[gate]}” ${daysWords(days)} their “${label}”`;
/** "71% of the cases with “Refund requested” less than 2 days before their “Performance date” go on to “Refund refused”, 8% of the others with that step.", "... have Resultado “Suspenso”, 6% ..." */
export const shortBeforeSentence = (item: ShortBefore, names: readonly string[]): ComparisonText[] =>
  [{ b: `${shareText(item.held, item.cases)} of the cases with ${whose(item, names)}` }, item.said ? " have " : " go on to ", { b: item.said ? `${item.said.column} “${item.said.value}”` : `“${names[item.step]}”` }, `, ${item.othersHeld ? shareText(item.othersHeld, item.others) : "none"} of those where it comes earlier.`];
export const shortBeforeCases = (item: ShortBefore, names: readonly string[]): string => `cases with ${whose(item, names)}`;
