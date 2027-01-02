// Round LM-C274: steps that all cases take on a few set days.
//
// A town offers its school places on 3 March, and once more on 15 April. Whoever applies on 8 January waits for eight weeks, on the 31st
// for five: "Since Fri 24 Jan cases take 6.6 days less, 7.7 days less between “Domanda controllata” and “Posto offerto”" was the first
// thing told, of a school office where nothing had changed. The same goes for a panel that meets every other month and for whatever is
// done to all at once. Told is on which days, and that cases wait for them; what only follows from it is no change.
//
// Steps of certain weekdays, or days of the month, are week-times.ts' and told as those.
import type { SpanMeasure } from "./attribute-breakdown";
import { dayWords } from "./case-groups";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { timeOf, type GroupOverview } from "./group-overview";
import type { LogChanges } from "./log-changes";
import { clockOffset, type LogClock } from "./log-clock";
import { shareText } from "./share-words";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { CaseTime } from "./value-changes";

export interface SetDays {
  step: number;
  /** Others that come on the same days instead of it: "Offered", "On the waiting list". */
  beside: readonly number[];
  /** The days ("2025-03-03") in order, and how many cases come to the step on each. */
  days: readonly { day: string; cases: number }[];
  /** How many come to it on these days, and at all. */
  held: number;
  of: number;
  /** How long they typically wait for it (seconds), and its part of all time between steps. */
  typical: number;
  share: number;
  /** Days from one to the next, typically. */
  apart: number;
}

const DAY = 86_400_000;
/** Cases that come to the step, and on each of its days on average, at least. */
const FEWEST = 60, EACH = 8;
/** The part of its times on those days; how many days the steps before it are spread over at least, and how many times as many as its own. */
const NEARLY_ALL = 0.85, SPREAD = 10, TIMES_AS_MANY = 4;
/** The part of all time between steps that goes by waiting for it, at least. */
const HOLDS = 0.05;
const MOST_TOLD = 2;
/** Days that come around this often keep nobody waiting for long. */
const A_WEEK = 7;
/** Days named one by one. */
const NAMED = 3;

const setDaysOf = sharedSlices<SetDays[]>();
export const setDaySlices = (table: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<SetDays[]> => setDaysOf(table, [clock, measure], () => readSetDays(table, clock, measure));

function* readSetDays({ offsets, steps, ends, names, ids }: FlatCases, clock: LogClock, measure: SpanMeasure): Slices<SetDays[]> {
  const size = ids.length, on = names.map(() => new Map<number, number>()), before = names.map(() => new Map<number, number>()), times = new Int32Array(names.length);
  const dayOf = (time: number) => Math.floor((time + 60_000 * clockOffset(clock, time)) / DAY), add = (days: Map<number, number>, day: number) => { days.set(day, (days.get(day) ?? 0) + 1); };
  // Each case's first time at each step, held against the step right before it.
  const seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let last = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      const step = steps[at];
      if (seen[step] !== index && !Number.isNaN(last)) { times[step]++; add(on[step], dayOf(ends[at])); add(before[step], dayOf(last)); }
      seen[step] = index; last = ends[at];
    }
  } });
  /** The fewest days with nearly all of them, the fullest first. */
  const fullest = (days: Map<number, number>, all: number): [number, number][] => { const sorted = [...days].sort((a, b) => b[1] - a[1]); let held = 0, many = 0; while (many < sorted.length && held < NEARLY_ALL * all) held += sorted[many++][1]; return sorted.slice(0, many); };
  const own = new Map<number, [number, number][]>();
  for (const [step] of names.entries()) {
    if (times[step] < FEWEST) continue;
    const days = fullest(on[step], times[step]);
    if (times[step] < EACH * days.length) continue;
    const spread = fullest(before[step], times[step]).length;
    if (spread >= SPREAD && spread >= TIMES_AS_MANY * days.length) own.set(step, days);
  }
  if (!own.size) return [];
  const waits = new Map([...own.keys()].map((step) => [step, [] as number[]]));
  let all = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let last = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      if (!Number.isNaN(last) && ends[at] >= last) { const waited = measure(last, ends[at]); all += waited; if (seen[steps[at]] !== -2 - index) waits.get(steps[at])?.push(waited); }
      seen[steps[at]] = -2 - index; last = ends[at];
    }
  } });
  const found: SetDays[] = [];
  for (const [step, days] of own) {
    const sorted = ascending(waits.get(step)!), sum = sorted.reduce((total, wait) => total + wait, 0), typical = sorted[Math.ceil(0.5 * sorted.length) - 1] ?? 0, share = all ? sum / all : 0;
    if (share < HOLDS || typical < DAY / 1000 / 2) continue;
    // A weekly run is week-times.ts': on certain weekdays.
    const inOrder = [...days].sort((a, b) => a[0] - b[0]), gaps = ascending(inOrder.slice(1).map(([day], at) => day - inOrder[at][0]));
    const apart = gaps[Math.ceil(0.5 * gaps.length) - 1] ?? 0;
    if (days.length > NAMED && apart <= A_WEEK) continue;
    found.push({ step, beside: [], days: inOrder.map(([day, cases]) => ({ day: new Date(day * DAY).toISOString().slice(0, 10), cases })), held: days.reduce((total, [, cases]) => total + cases, 0), of: times[step], typical, share, apart });
  }
  const told: SetDays[] = [];
  for (const item of found.sort((a, b) => b.share - a.share)) {
    const same = told.findIndex(({ days }) => item.days.every(({ day }) => days.some((other) => other.day === day)));
    if (same >= 0) told[same] = { ...told[same], beside: [...told[same].beside, item.step] }; else told.push(item);
  }
  return told.slice(0, MOST_TOLD);
}

/** Whether a wait is one for these days. */
const forThem = (found: readonly SetDays[]) => (time: Pick<CaseTime, "to">): boolean => found.some(({ step, beside }) => step === time.to || beside.includes(time.to));

/** Without the changes that only say that whoever comes later has a shorter wait for the same day. */
export function withoutSetDays<P extends GroupOverview | null, C extends LogChanges | null>(periods: P, changes: C, found: readonly SetDays[]): { periods: P; changes: C } {
  if (!found.length) return { periods, changes };
  const theirs = forThem(found), mainly = (reasons: readonly (Pick<CaseTime, "to"> & { gap: number })[] | undefined, by: number) => { const [first] = [...reasons ?? []].filter(({ gap }) => Math.sign(gap) === Math.sign(by)).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)); return first !== undefined && theirs(first); };
  const { change } = periods ?? {}, gone = Boolean(change && mainly(change.reasons.map(({ time, gap }) => ({ to: timeOf(periods!, time).to, gap })), change.mean[1] - change.mean[0]));
  return {
    periods: gone ? { ...periods!, change: null } as P : periods,
    changes: changes && { ...changes, ...(gone ? { whole: [], only: undefined, besides: undefined } : {}), parts: changes.parts.filter(({ reasons, mean }) => !mainly(reasons, mean[1] - mean[0])),
      times: changes.times.filter(({ value }) => !(value.kind === "time" && theirs(value))), ...(changes.spells ? { spells: changes.spells.filter(({ reasons, mean }) => !mainly(reasons, mean[1] - mean[0])) } : {}) } as C,
  };
}

/** Round TA: nor the waits for a day the case names (before-date.ts): what is booked later is paid on the same day, and waits less for it. How long whole cases take is still told: they may have got other days. */
export const withoutWaitsFor = <C extends LogChanges | null>(changes: C, steps: readonly number[]): C =>
  changes && steps.length ? { ...changes, times: changes.times.filter(({ value }) => !(value.kind === "time" && steps.includes(value.to))) } as C : changes;

const inWords = (days: SetDays["days"], of: number): string => { const words = days.map(({ day, cases }) => `${dayWords(day)}${days.length > 1 ? ` (${shareText(cases, of)})` : ""}`), last = words.length - 1; return last ? `${words.slice(0, last).join(", ")} and ${words[last]}` : words[0]; };
const NUMBERS = ["", "one", "two", "three"];

/** "“Offer sent” comes on two days, 3 Mar 2025 (81%) and 15 Apr 2025 (13%): cases typically wait 34 days for it, the longer the earlier they come." */
export function setDaysSentence({ step, beside, days, held, of, typical, apart }: SetDays, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const few = days.length <= NAMED, most = held >= 0.98 * of ? " only" : ` in ${shareText(held, of)} of the cases`;
  return [{ b: [step, ...beside].map((other) => `“${names[other]}”`).join(" or ") }, " comes on ", { b: few ? `${NUMBERS[days.length]} ${days.length === 1 ? "day" : "days"}` : `${days.length} days` }, `${most}, ${few ? inWords(days, of) : `typically ${apart} days apart`}: cases typically wait `, { b: duration(typical) }, ` for ${beside.length ? "them" : "it"}, the longer the earlier they come${few ? "" : " after the last one"}.`];
}
