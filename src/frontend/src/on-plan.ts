// Round LM-C268: when a step was planned for, and when it came.
//
// A theatre list has "Scheduled start" and "Wheels in", a flight its planned and its real departure, a field service the time a
// visit was agreed for. That operations begin late in one room, and that one specialty's run over what was planned for them, is
// what such a list is kept for, and nothing said it: planned starts were left out of the dates a case can be held to, and a
// target by a planned end asked whether the whole case was over by then. Here each planned time is held against the step that
// comes nearest to it, and it is said how many come late, and whose.
//
// Round LM-C269: and where every row has a plan of its own (step-plans.ts), each step against that: which steps come late, who does
// them then, and which others are late after them.
//
// Round LM-C270: and since when. That Norda boards late in 14% of its cases reads as how Norda is; it was 8% until October and is 31% since.
//
// Round LM-C272: and where the plan is a day: a painting is lent until the end of April, and one borrower in three weeks of its own sends it
// back in May. "Loan end" is no word for a deadline to the target that is offered, and a day was left out here, as of nine o'clock on it nobody
// can say whether that was late. The day after it is.

import { arrivesWith } from "./agreed-times";
import { namesTheDoers } from "./doer-ids";
import type { CaseDate } from "./case-dates";
import { nearestDay, type ClockPlan } from "./clock-plans";
import { compareMedians, saysNothing, stepsNamedLike, stepsNamedSo } from "./attribute-breakdown";
import { NO_VALUE, saysOutcome, type CaseColumns } from "./case-columns";
import { MET, MISSED, OPEN } from "./case-target";
import { errorsAmong } from "./chance";
import type { ComparisonText, GroupName } from "./compare";
import { plannedColumnName } from "./csv-column-guess";
import { flatSpan, type FlatCases } from "./flat-cases";
import { changePoint } from "./group-overview";
import type { CasePeriods } from "./log-parts";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { stepPlanSlices, type StepPlan } from "./step-plans";
import { startNamed } from "./step-durations";
import { ascending } from "./sorted";
import { longDuration } from "./timing-overview";
import { BY, mostOftenSlices, oftenWords, withinText, type LateWhy } from "./target-late";

export interface OnPlan {
  /** The planned column's name, and the step held against it: when it `begun`, or was done. */
  label: string;
  step: number;
  begun: boolean;
  /** Seconds after the plan that are still in time. */
  leeway: number;
  /** Seconds after (less than 0: before) the plan, of half the cases at most. */
  typical: number;
  /** Round LM-C296: seconds after the plan of half the late ones at most. */
  lateBy?: number;
  /** Cases with both times, those more than the leeway before the plan, and the places of those after it. */
  cases: number;
  early: number;
  late: Int32Array;
  /** The value whose cases are late most often. */
  often: LateWhy["often"];
  /** Round LM-C270: the period since which it is late more, or less, often: with the value above alone (`of`: "often"), in all cases, or (round LM-C272) with a value of its own; the shares before and since. */
  since?: { name: GroupName; of: "often" | "all" | { label: string; value: string }; shares: readonly [number, number] };
  /** Round LM-C269: each step has a planned time of its own, on its row. */
  own?: true;
  /** Planned are days: late is what comes after them. */
  days?: true;
  /** The steps that are late too in most of the cases where this one is, and hardly else. */
  then?: readonly number[];
  /** Not all cases come to the step. */
  some?: true;
  /** Round LM-C307: most cases come after the planned time, those of this value far longer after it than the others: seconds after it, typically. */
  far?: { label: string; value: string; typical: number; others: number };
  /** Round LM-C307: other steps that are late as often, and with the same value. */
  alike?: readonly number[];
  /** For the table only: hardly any are late, or only after a step before. */
  quiet?: true;
}

const MINUTE = 60, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Up to a quarter of an hour is on time where a day is planned by the hour, else a day; what mostly comes later than two weeks is not held to its plan. */
const LEEWAYS: readonly (readonly [typical: number, leeway: number])[] = [[6 * HOUR, 15 * MINUTE], [14 * DAY, DAY]];
/** The part of the cases with a planned time that must come to the step, and how many. */
const COME_TO_IT = 0.6, FEWEST = 50;
/** The part of the cases that must be late, and how many, for it to be told. */
const LATE = 0.05, FEWEST_LATE = 20;
/** Round LM-C269: steps told of one planned column, of how many of the late cases a step before must have been late too for it to be why, and the people looked at. */
const MOST_TOLD = 4, FOLLOWS = 0.75, MOST_PEOPLE = 100, NEARLY_ALL = 0.98;
/** What stands for the ones who did the step among the columns. */
/** Cases the nearest step is looked for in, spread over the log. */
const SAMPLED = 2000;

/** A plan for when a step is done, not for when it begins. */
const END_NAMED = /end|finish|complet|due|deadline|until|\bby\b|fertig|ende|fällig|frist|échéance|limite|tope|butoir|délai|plazo|fin\b|vencim/iu;

const middle = (numbers: number[]) => { const sorted = ascending(numbers); return sorted[Math.ceil(0.5 * sorted.length) - 1]; };

/** Round LM-C272: the day something is over by its name: "Loan end", "Rented until", "Mietende", "Gültig bis"; most cases must keep to it for it to be a plan. */
const OVER_NAMED = /(?:^|[^a-z])(?:end|ends|ending|until|till|expiry|expires|expiration|return date|ende|bis|ablauf|einde|tot|fin|fine|fim|hasta|jusqu'?au|scadenza|slut|koniec)(?:[^a-z]|$)|[a-z]{3}(?:ende|ablauf|einde)$/;
const plainName = (label: string) => label.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
const KEPT = 0.6;

/** When a case first came to a step (ms), or began it; NaN where it did not. */
function firstTime({ offsets, steps, ends, starts }: FlatCases, index: number, step: number, begun: boolean): number {
  let first = NaN;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (steps[at] !== step) continue;
    const time = begun ? starts![at] : ends[at];
    if (!Number.isNaN(time) && !(time >= first)) first = time;
  }
  return first;
}

/**
 * The step whose times lie nearest to the planned ones, by name where the column's says which one it is. Round LM-C272: of days the one that keeps
 * to them best: a loan is closed a few days after it was returned, which may be as near to the day it ends.
 */
function* nearestStep(table: FlatCases, { label, at, days }: CaseDate, named = true, taken: readonly { step: number; begun: boolean }[] = []): Slices<{ step: number; begun: boolean; apart: number } | null> {
  const { names, offsets, steps, ends, starts } = table, size = table.ids.length, like = named ? stepsNamedLike(label, names) : null, stride = Math.max(1, size / SAMPLED);
  const apart = Array.from({ length: 2 * names.length }, (): number[] => []);
  let dated = 0;
  for (let place = 0; place < size; place += stride) {
    const index = Math.floor(place), planned = at[index];
    if (Number.isNaN(planned)) continue;
    dated++;
    const seen = new Set<number>();
    for (let event = offsets[index]; event < offsets[index + 1]; event++) {
      const step = steps[event];
      if (seen.has(step) || like && !like[step]) continue;
      seen.add(step);
      if (!Number.isNaN(ends[event])) apart[2 * step].push((ends[event] - planned) / 1000);
      if (starts && !Number.isNaN(starts[event])) apart[2 * step + 1].push((starts[event] - planned) / 1000);
    }
  }
  yield;
  let best: { step: number; begun: boolean; apart: number } | null = null, least = Infinity;
  apart.forEach((own, place) => {
    if (!own.length || own.length < COME_TO_IT * dated || taken.some(({ step, begun }) => 2 * step + Number(begun) === place)) return;
    const typical = middle(own.map(Math.abs)), usual = days ? middle(own) : 0, spread = days ? middle(own.map((off) => Math.abs(off - usual))) : typical;
    if (days && typical > LEEWAYS.at(-1)![0] || best && spread >= least) return;
    best = { step: place >> 1, begun: place % 2 === 1, apart: typical }; least = spread;
  });
  return best;
}

/** Whether every case is late: of those a filter kept because they are, that is no news. */
export const onlyLate = ({ late, cases }: OnPlan): boolean => late.length === cases;

/** Of a change where one value is late most often, how much of it there may be among the others for it to be told of that value alone. */
const ELSEWHERE = 0.25;
/** Cases before and since of a value that is not the one late most often, and how many of them must be late. */
const FEWEST_SINCE = 30, LATE_SINCE = 15;
/** So many late ones would be expected on either side if nothing had changed: that none of fifty was late where one in ten is says little. */
const LATE_EXPECTED = 8;
const moreOrLess = (before: number, since: number) => Math.abs(since - before) >= Math.max(0.05, 0.25 * Math.min(before, since));

/** Cases by period, and how many of them are late. */
interface Tally { cases: number[]; late: number[] }
const share = ({ cases, late }: Tally, from: number, to: number) => { const sum = (counts: number[]) => counts.slice(from, to).reduce((all, count) => all + count, 0); return sum(late) / sum(cases); };
const without = (all: Tally, own: Tally): Tally => ({ cases: all.cases.map((count, at) => count - own.cases[at]), late: all.late.map((count, at) => count - own.late[at]) });
/** Since when the cases of one side come late more or less often, where the others go on as before. */
function changeOf(own: Tally, others: Tally, errors: number): NonNullable<ReturnType<typeof changePoint>> | null {
  const found = changePoint(own.cases, own.late, own.late, errors, moreOrLess);
  if (!found) return null;
  const gap = found.mean[1] - found.mean[0], moved = share(others, found.at, own.cases.length) - share(others, 0, found.at);
  return moved * Math.sign(gap) <= ELSEWHERE * Math.abs(gap) ? found : null;
}

/**
 * Since when a step comes late more or less often: with the value that has it most, where the others go on as before, or in all cases. Round LM-C272:
 * or with another value than that: one borrower had always sent its loans back late, and nothing was said of the one that has since August.
 */
function sinceWhen(met: ArrayLike<number>, often: OnPlan["often"], columns: CaseColumns | undefined, when: CasePeriods | null): Pick<OnPlan, "since"> {
  if (!when) return {};
  const wide = when.periods.length, none = (): Tally => ({ cases: new Array<number>(wide).fill(0), late: new Array<number>(wide).fill(0) }), all = none();
  const counted = (index: number) => when.of[index] >= 0 && (met[index] === MET || met[index] === MISSED);
  for (let index = 0; index < met.length; index++) if (counted(index)) { all.cases[when.of[index]]++; if (met[index] === MISSED) all.late[when.of[index]]++; }
  const values = [...columns?.values() ?? []].filter(({ tells }) => tells).map((column) => {
    const own = column.values.map(none);
    for (let index = 0; index < met.length; index++) if (column.of[index] !== NO_VALUE && counted(index)) { const tally = own[column.of[index]]; tally.cases[when.of[index]]++; if (met[index] === MISSED) tally.late[when.of[index]]++; }
    return { column, own };
  });
  const name = (at: number) => when.periods[at].name, most = often && values.find(({ column }) => column.label === often.label), usual = most?.own[most.column.values.indexOf(often!.value)];
  const own = usual && changeOf(usual, without(all, usual), 4);
  if (own) return { since: { name: name(own.at), of: "often", shares: own.mean } };
  const errors = Math.max(4, errorsAmong(wide * values.reduce((sum, { own }) => sum + own.length, 1)));
  let best: { weight: number; since: NonNullable<OnPlan["since"]> } | null = null;
  for (const { column, own } of values) for (const [place, tally] of own.entries()) {
    if (tally === usual || saysNothing(column.values[place]) || column.label === BY) continue;
    const found = changeOf(tally, without(all, tally), errors), fewer = found ? Math.min(...found.cases) : 0, latest = found ? found.cases[0] * found.mean[0] + found.cases[1] * found.mean[1] : 0, enough = found && fewer >= FEWEST_SINCE && fewer * latest >= LATE_EXPECTED * (found.cases[0] + found.cases[1]) && Math.max(...found.cases.map((cases, side) => cases * found.mean[side])) >= LATE_SINCE, weight = found && enough ? Math.abs(found.mean[1] - found.mean[0]) * Math.sqrt(found.cases[0] + found.cases[1]) : 0;
    if (found && weight > (best?.weight ?? 0)) best = { weight, since: { name: name(found.at), of: { label: column.label, value: column.values[place] }, shares: found.mean } };
  }
  if (best) return { since: best.since };
  const every = changePoint(all.cases, all.late, all.late, 4, moreOrLess);
  return every ? { since: { name: name(every.at), of: "all", shares: every.mean } } : {};
}

/**
 * Round LM-C272: the cases it can be known of whether they are late. What was due last week and is not back yet is missing among the late ones, so
 * the last months of every log looked better than they were: only what was due long enough before the log's end counts for since when, as long as nine
 * in ten of the late ones take.
 */
function longDue(met: Int8Array, plannedAt: (index: number) => number, offs: readonly number[], leeway: number, table: FlatCases): Int8Array {
  const lates = ascending(offs.filter((off) => off > leeway)), end = flatSpan(table)?.[1];
  if (!lates.length || end === undefined) return met;
  const until = end - 1000 * lates[Math.ceil(0.9 * lates.length) - 1];
  return met.map((state, index) => state !== OPEN && plannedAt(index) > until ? OPEN : state);
}

const plansOf = sharedSlices<OnPlan[]>();
/** The steps that have a planned time, where some come late; one for each planned column. `when`: the periods the cases started in, to say since when. */
export const onPlanSlices = (table: FlatCases, when: CasePeriods | null = null, clocks: readonly ClockPlan[] | null = null): Slices<OnPlan[]> => plansOf(table, [when, clocks], () => findPlans(table, when, clocks ?? []));

/** Round LM-C290: how long before or after a time of day the step held against it typically is at most (seconds), the part of the cases that may be late for it to be a time they were to keep, and how many steps are tried. */
const AT_CLOCK = HOUR, MOST_LATE = 0.75, STEPS_TRIED = 3;
/**
 * Round LM-C290: the steps that come around a time of day the cases were agreed for ("Appointment 09:15", "Shift start 22:00"), the nearest first. Patients
 * arrive before their appointment, all of them, and it is when they are called in that is late.
 */
function* stepsAround(table: FlatCases, at: ArrayLike<number>, planned: (agreed: number, time: number) => number = nearestDay): Slices<{ step: number; begun: boolean; apart: number }[]> {
  const { names, offsets, steps, ends, starts } = table, size = table.ids.length, stride = Math.max(1, size / SAMPLED), apart = Array.from({ length: 2 * names.length }, (): number[] => []);
  let timed = 0;
  for (let place = 0; place < size; place += stride) {
    const index = Math.floor(place), seen = new Set<number>();
    if (Number.isNaN(at[index])) continue;
    timed++;
    for (let event = offsets[index]; event < offsets[index + 1]; event++) {
      if (seen.has(steps[event])) continue;
      seen.add(steps[event]);
      for (const [begun, time] of [ends[event], starts ? starts[event] : NaN].entries()) if (!Number.isNaN(time)) apart[2 * steps[event] + begun].push(Math.abs(time - planned(at[index], time)) / 1000);
    }
  }
  yield;
  return apart.flatMap((own, place) => own.length && own.length >= COME_TO_IT * timed ? [{ step: place >> 1, begun: place % 2 === 1, apart: middle(own) }] : []).filter((near) => near.apart <= AT_CLOCK)
    // Round LM-C323: whoever has an appointment is late by when they arrive, though the next step may lie nearer to it.
    .sort((a, b) => Number(arrivesWith(names[b.step])) - Number(arrivesWith(names[a.step])) || a.apart - b.apart).slice(0, STEPS_TRIED);
}

/** Round LM-C314: "Exchange (target)" is held to "Exchange" or to nothing; "Planned end of loan" not to "On loan". */
const ITS_END = /(?:^|[^a-z])(?:end|ende|until|bis|back|fin|fine)(?:[^a-z]|$)/i;

/** Round LM-C326: how long others may speak ("Neighbour Consultation Expiry Date"): nothing is to be done by then, and "“Site Visit” comes after it" says nothing. */
const HEARD_UNTIL = /(?:^|[^a-z])(?:consult(?:ation|ee)s?|comments?|publicity|site notice|press notice|advert(?:isement)?|objections?|representations?|enquête|anhörung|auslegung)(?:[^a-z].*)?(?:[^a-z])(?:expir(?:y|es|ation)|ends?|ending|until|till|closes?|closing|ende|bis|fin)(?:[^a-z]|$)/;

const isAt = (one: { step: number; begun: boolean }, other: { step: number; begun: boolean }) => one.step === other.step && one.begun === other.begun;

function* findPlans(table: FlatCases, when: CasePeriods | null, clocks: readonly ClockPlan[]): Slices<OnPlan[]> {
  const found: OnPlan[] = [];
  for (const date of table.dates?.values() ?? []) {
    if (date.agreed) {
      for (const near of yield* stepsAround(table, date.at, (agreed) => agreed)) {
        if (found.some(({ step, begun }) => step === near.step && begun === near.begun)) continue;
        const held = yield* heldTo(table, date.label, (index) => date.at[index], near, 15 * MINUTE, false, when);
        if (!held || held.late.length > MOST_LATE * held.cases) continue;
        found.push(held);
        break;
      }
      continue;
    }
    if (HEARD_UNTIL.test(plainName(date.label)) && !stepsNamedLike(date.label, table.names)) continue;
    // Of a day alone nobody can say whether nine o'clock was late: the day after it is.
    const { days } = date, planned = plannedColumnName(date.label);
    if (!planned && !(days && (date.named || OVER_NAMED.test(plainName(date.label))))) continue;
    const first = (yield* nearestStep(table, date)) ?? (days && !(planned && !ITS_END.test(date.label) && stepsNamedSo(date.label, table.names)) ? yield* nearestStep(table, date, false) : null);
    // Round LM-C325: an order of SAP is planned from one day to another, and starts about as steadily before the second as it ends around it: held to the start as well, the end
    // was held to nothing, and that one kind of orders is done late in half of them stood nowhere. Of a step that has its plan already, the next one that lies nearer.
    const again = first && days && found.some((other) => isAt(other, first)) ? yield* nearestStep(table, date, false, found) : null, near = again && again.apart < first!.apart ? again : first, leeway = near && (days ? 0 : LEEWAYS.find(([typical]) => near.apart <= typical)?.[1]);
    if (!near || leeway === undefined || leeway === null || found.some(({ step, begun }) => step === near.step && begun === near.begun)) continue;
    const held = yield* heldTo(table, date.label, (index) => date.at[index], near, leeway, days, when);
    if (held) found.push(held);
  }
  for (const plan of clocks) for (const near of yield* stepsAround(table, plan.at)) {
    if (found.some(({ step, begun }) => step === near.step && begun === near.begun)) continue;
    const held = yield* heldTo(table, plan.label, (index, time) => nearestDay(plan.at[index], time), near, 15 * MINUTE, false, when);
    if (!held || held.late.length > MOST_LATE * held.cases) continue;
    found.push(held);
    break;
  }
  for (const plan of yield* stepPlanSlices(table)) found.push(...yield* ownPlans(table, plan, when));
  return toldOnce(yield* firstFarFirst(table, found));
}

/** How much two shares may differ and be the same one. */
const AS_OFTEN = 0.05;
/** And how many times longer the late ones of one step may typically be late than those of another. */
const AS_LATE = 2;
const oftenAs = ({ often: one }: OnPlan, { often: other }: OnPlan) => Boolean(one && other && one.label === other.label && one.value === other.value && one.range === other.range);
/** "4 days", "the same day" or "2 days before it". */
const afterPlan = (seconds: number): string => Math.abs(seconds) < DAY ? "the same day" : seconds < 0 ? `${longDuration(-seconds)} before it` : longDuration(seconds);
const farAs = ({ far: one }: OnPlan, { far: other }: OnPlan) => Boolean(one && other && one.label === other.label && one.value === other.value);
/** What is published a month late is opened and awarded a month late as well: those that come far after their plan by where in the cases they stand, the first first. */
function* firstFarFirst({ steps, offsets, ids }: FlatCases, found: readonly OnPlan[]): Slices<OnPlan[]> {
  const far = found.filter((item) => item.far);
  if (far.length < 2) return [...found];
  const places = new Map(far.map((item) => [item.step, { sum: 0, times: 0 }]));
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) { const own = places.get(steps[at]); if (own) { own.sum += at - offsets[index]; own.times++; } } });
  const place = ({ step }: OnPlan) => { const { sum, times } = places.get(step)!; return sum / Math.max(1, times); };
  far.sort((one, other) => place(one) - place(other));
  return found.map((item) => item.far ? far.shift()! : item);
}
/**
 * Round LM-C307: a train that leaves Hagen late arrives in Schwerte late, which its "Ankunft Soll" said again beside "Abfahrt Soll"; an agency's
 * vendor that delivers its translations late does so with the edits as well, and each of them was a line of its own. What another planned column
 * says of a step told as late "too", or of the same office a month behind, stands in the table alone, and steps late alike with the same value are one line.
 */
export function toldOnce(found: readonly OnPlan[]): OnPlan[] {
  const told: OnPlan[] = [];
  return found.flatMap((item) => {
    if (item.quiet) return [item];
    const known = told.find((other) => other.label !== item.label && (farAs(other, item) || oftenAs(other, item) && other.then?.includes(item.step) || other.step === item.step && (oftenAs(other, item) || !other.far && !item.far && !other.often && !item.often)));
    if (known) return [{ ...item, quiet: true as const }];
    const alike = item.own && !item.far && !item.then && !item.since ? told.find((other) => other.own && other.label === item.label && other.begun === item.begun && !other.far && !other.then && !other.since &&
      // Round LM-C318: an insurer's three tasks late in 8 to 10% of the claims, with nobody more than others, were three lines of the same words.
      (!other.often && !item.often && Math.max(other.lateBy ?? 0, item.lateBy ?? 0) <= AS_LATE * Math.min(other.lateBy ?? 0, item.lateBy ?? 0) || oftenAs(other, item) && Math.abs(other.often!.late / other.often!.of - item.often!.late / item.often!.of) <= AS_OFTEN) && Math.abs(other.late.length / other.cases - item.late.length / item.cases) <= AS_OFTEN) : undefined;
    if (alike) { alike.alike = [...alike.alike ?? [], item.step]; return [{ ...item, quiet: true as const }]; }
    const own = { ...item };
    told.push(own);
    return [own];
  });
}

/** One step against when it was planned for (ms; `time`: when it was done), where enough come late. */
function* heldTo(table: FlatCases, label: string, plannedAt: (index: number, time: number) => number, { step, begun }: { step: number; begun: boolean }, leeway: number, days: boolean, when: CasePeriods | null): Slices<OnPlan | null> {
  const size = table.ids.length, met = new Int8Array(size).fill(OPEN), offs: number[] = [], late: number[] = [], places = new Int32Array(size).fill(-1);
  let early = 0;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const time = firstTime(table, index, step, begun), exact = (time - plannedAt(index, time)) / 1000, off = days ? DAY * Math.ceil(exact / DAY) : exact;
      if (Number.isNaN(off)) continue;
      offs.push(off);
      places[index] = table.steps.indexOf(step, table.offsets[index]);
      met[index] = off > leeway ? MISSED : MET;
      if (off > leeway) late.push(index); else if (off < -leeway) early++;
    }
  });
  if (offs.length < FEWEST || late.length < Math.max(FEWEST_LATE, LATE * offs.length)) return null;
  if (days && offs.length - late.length < KEPT * offs.length) return yield* farBehind(table, { label, step, begun, leeway, typical: middle(offs), cases: offs.length, early, often: null, days }, (index) => {
    const time = met[index] === OPEN ? NaN : firstTime(table, index, step, begun);
    return DAY * Math.ceil((time - plannedAt(index, time)) / (1000 * DAY));
  });
  // Round LM-C286: one carer comes half an hour late to nine visits in ten, and "with Area “North” that is 54%" was all that was told: who did the step was no column.
  const columns = withPeople(table, places), often = yield* mostOftenSlices({ met }, { ...table, columns });
  return { label, step, begun, leeway, typical: middle(offs), ...lateBy(offs, leeway), cases: offs.length, early, late: Int32Array.from(late), often, ...sinceWhen(longDue(met, (index) => plannedAt(index, firstTime(table, index, step, begun)), offs, leeway, table), often, table.columns, when), ...(days ? { days } : {}) };
}

/** Round LM-C307: how much further after the plan than the others' a value's cases must come: so many times as long, and this much longer. */
const TIMES_AS_FAR = 2, FURTHER = 3 * DAY;
/**
 * Round LM-C307: a town publishes nearly every tender a few days after the planned one, so no case is held to that day and nothing was said, though
 * one of its offices is a month behind. Whose cases come furthest after the plan, where most come after it at all.
 */
function* farBehind(table: FlatCases, plan: Omit<OnPlan, "late" | "days"> & { days: true }, offOf: (index: number) => number): Slices<OnPlan | null> {
  const size = table.ids.length, offs = Float64Array.from({ length: size }, (_, index) => offOf(index)), columns = [...table.columns?.values() ?? []].filter(({ tells, label }) => tells && !saysOutcome(label));
  const all = ascending(offs.filter((off) => !Number.isNaN(off))), looked = columns.reduce((sum, { values }) => sum + values.length, 1);
  yield;
  let best: { far: NonNullable<OnPlan["far"]>; of: Uint8Array; place: number; weight: number } | null = null;
  for (const { label, values, of } of columns) {
    yield;
    const parts = values.map((): number[] => []);
    for (let index = 0; index < size; index++) if (of[index] !== NO_VALUE && !Number.isNaN(offs[index])) parts[of[index]].push(offs[index]);
    for (const [place, part] of parts.entries()) {
      if (saysNothing(values[place]) || part.length < Math.max(FEWEST_LATE, LATE * all.length)) continue;
      const compared = compareMedians(all, ascending(Float64Array.from(part)), FURTHER, true, looked);
      if (!compared || compared.median < TIMES_AS_FAR * Math.max(DAY, compared.othersMedian)) continue;
      const weight = (compared.median - compared.othersMedian) * Math.sqrt(part.length);
      if (weight > (best?.weight ?? 0)) best = { far: { label, value: values[place], typical: compared.median, others: compared.othersMedian }, of, place, weight };
    }
  }
  if (!best) return null;
  const { far, of, place } = best;
  return { ...plan, far, late: Int32Array.from(offs.keys()).filter((index) => of[index] === place && offs[index] > Math.max(plan.leeway, far.others)) };
}

/** The people who did each of these steps (its place in the flat cases, -1 for none), as one more column of the cases. */
function withPeople({ columns, people }: FlatCases, places: Int32Array): CaseColumns {
  const all = new Map(columns);
  if (!people || people.names.length > MOST_PEOPLE) return all;
  const of = Uint8Array.from(places, (place) => place < 0 || people.of[place] < 0 ? NO_VALUE : people.of[place]);
  // Where the same one always does it nobody else can be held against them.
  if (new Set(of.filter((place) => place !== NO_VALUE)).size > 1) {
    // Their ids say no more than their names do.
    for (const [key, column] of all) if (namesTheDoers(column.label, of.length, (at) => column.of[at], (at) => of[at], NO_VALUE)) all.delete(key);
    all.set(BY, { label: BY, values: people.spelled ?? people.names, of, tells: true });
  }
  return all;
}

/** Each step against the time planned on its own row, the first time a case comes to it. */
function* ownPlans(table: FlatCases, { label, at: planned, days }: StepPlan, when: CasePeriods | null): Slices<OnPlan[]> {
  const { names, offsets, steps, ends, starts } = table, size = table.ids.length;
  const offOf = (at: number, begun: boolean) => { const off = ((begun ? starts![at] : ends[at]) - planned[at]) / 1000; return days ? DAY * Math.ceil(off / DAY) : off; };
  // Whether the plan is for when steps begin or for when they are done: as its name says, else what it lies nearer to.
  let begun = false;
  if (starts) {
    const apart = [[], []] as number[][], every = Math.max(1, Math.floor(steps.length / SAMPLED));
    for (let at = 0; at < steps.length; at += every) if (!Number.isNaN(planned[at]) && !Number.isNaN(starts[at])) [false, true].forEach((which) => { apart[Number(which)].push(Math.abs(offOf(at, which))); });
    begun = startNamed(label) || apart[0].length > 0 && !END_NAMED.test(label) && middle(apart[1]) < middle(apart[0]);
  }
  /**
   * Round LM-C296: a task nobody has done yet stands in the log at the day it was given out, without a start, and counted as done in time: 45% of the
   * laptops came late, where it was 48% of those handed over. Steps without a start that hardly ever come late, where the others do, are such tasks.
   */
  let notDone = false;
  if (starts && !begun) {
    const late = [0, 0], all = [0, 0];
    yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (!Number.isNaN(planned[at]) && !Number.isNaN(ends[at])) { const side = Number(Number.isNaN(starts[at])); all[side]++; if (offOf(at, false) > 0) late[side]++; } });
    notDone = all[1] >= FEWEST_LATE && all[1] <= 0.5 * all[0] && late[1] <= 0.01 * all[1] && late[0] >= LATE * all[0];
  }
  /**
   * Round LM-C378: a ship's "ETA" mostly lies before the first thing she does, so it was no date of the case, and every step was held to it: "“ATB” is more
   * than a day later than “ETA”", "“Ops Completed” is more than a day later than “ETB”". One plan for the whole case is for the step that is named like it.
   */
  let same = true;
  yield* inChunks(size, (from, to) => { for (let index = from; same && index < to; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (!Object.is(planned[at], planned[at - 1])) { same = false; break; } });
  const like = same ? stepsNamedLike(label, names) : null;
  /** Where each case first comes to each step. */
  const firsts = names.map(() => new Int32Array(size).fill(-1));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (Number.isNaN(planned[at]) || Number.isNaN(begun ? starts![at] : ends[at]) || firsts[steps[at]][index] >= 0 || notDone && Number.isNaN(starts![at])) continue;
    firsts[steps[at]][index] = at;
  } });
  const found: OnPlan[] = [], states: Int8Array[] = [];
  for (const [step, places] of firsts.entries()) {
    yield;
    if (like && !like[step]) continue;
    const offs = Array.from(places).flatMap((at) => at < 0 ? [] : [offOf(at, begun)]);
    if (offs.length < FEWEST) continue;
    const apart = middle(offs.map(Math.abs)), leeway = days ? 0 : LEEWAYS.find(([typical]) => apart <= typical)?.[1];
    if (leeway === undefined || apart > LEEWAYS.at(-1)![0]) continue;
    const met = Int8Array.from(places, (at) => at < 0 ? OPEN : offOf(at, begun) > leeway ? MISSED : MET), late = Int32Array.from(met.keys()).filter((index) => met[index] === MISSED);
    // Round LM-C307: that tenders are published after the planned day "in 100% of the cases" says less than which office is a month behind.
    if (days && late.length > MOST_LATE * offs.length) {
      const far = yield* farBehind(table, { label, step, begun, leeway, typical: middle(offs), cases: offs.length, early: offs.filter((off) => off < -leeway).length, often: null, days, own: true, ...(offs.length < NEARLY_ALL * size ? { some: true as const } : {}) }, (index) => places[index] < 0 ? NaN : offOf(places[index], begun));
      if (far) { found.push(far); states.push(met); continue; }
    }
    const quiet = late.length < Math.max(FEWEST_LATE, LATE * offs.length), columns = withPeople(table, places), often = quiet ? null : yield* mostOftenSlices({ met }, { ...table, columns });
    found.push({ label, step, begun, leeway, typical: middle(offs), ...lateBy(offs, leeway), cases: offs.length, early: offs.filter((off) => off < -leeway).length, late, often, ...(quiet ? {} : sinceWhen(longDue(met, (index) => planned[places[index]], offs, leeway, table), often, columns, when)), own: true, ...(offs.length < NEARLY_ALL * size ? { some: true as const } : {}), ...(days ? { days } : {}), ...(quiet ? { quiet } : {}) });
    states.push(met);
  }
  // What is late only since a step before it was says nothing by itself.
  const order = found.map((_, at) => at).filter((at) => !found[at].quiet), then = new Map<number, number[]>();
  const times = begun ? starts! : ends, before = (one: number, other: number) => { let sooner = 0; for (const index of found[other].late) if (states[one][index] !== OPEN) sooner += Math.sign(times[firsts[found[other].step][index]] - times[firsts[found[one].step][index]]); return sooner > 0; };
  const both = (one: number, other: number) => { let cases = 0; for (const index of found[other].late) if (states[one][index] === MISSED) cases++; return cases; };
  for (const other of order) {
    yield;
    const why = order.filter((one) => one !== other && before(one, other)).map((one) => ({ one, cases: both(one, other) })).filter(({ one, cases }) => cases >= FOLLOWS * found[other].late.length && 2 * cases >= found[one].late.length);
    // The first of them, which the others only follow as well.
    const first = why.find(({ one }) => !why.some((sooner) => sooner.one !== one && before(sooner.one, one)));
    if (first) then.set(first.one, [...then.get(first.one) ?? [], other]);
  }
  const follows = new Set([...then.values()].flat());
  const told = order.filter((at) => !follows.has(at)).sort((a, b) => found[b].late.length / found[b].cases - found[a].late.length / found[a].cases).slice(0, MOST_TOLD);
  return [...told.map((at) => ({ ...found[at], ...(then.has(at) ? { then: then.get(at)!.map((other) => found[other].step) } : {}) })), ...found.filter((_, at) => !told.includes(at)).map((item) => ({ ...item, quiet: true as const }))];
}

/** Those that are told, without what stands in the table alone. */
export const toldPlans = (items: readonly OnPlan[] | undefined): readonly OnPlan[] => items?.filter(({ quiet }) => !quiet) ?? [];

const leewayWords = (leeway: number) => leeway < HOUR ? `${leeway / MINUTE} minutes` : "a day";
/**
 * Round LM-C296: how late the late ones are. "“Laptop handed over” is done after its “Due date” in 48% of the cases, typically on that day" was half of them
 * and all of them in one sentence, and said nothing of what being late comes to.
 */
const lateBy = (offs: readonly number[], leeway: number): Pick<OnPlan, "lateBy"> => { const late = offs.filter((off) => off > leeway); return late.length ? { lateBy: middle(late) } : {}; };
/** "4 minutes after it", "at that time". */
const offWords = (typical: number, days?: boolean) => Math.abs(typical) < MINUTE ? days ? "on that day" : "at that time" : `${longDuration(Math.abs(typical))} ${typical < 0 ? "before" : "after"} it`;
/** "is more than 15 minutes later than “Scheduled start”", "is done after its “Due date”". */
const lateWords = ({ label, begun, leeway, own, days }: OnPlan) => days ? `${begun ? "begins" : own ? "is done" : "comes"} after ${own ? "its " : ""}“${label}”` : `${begun ? "begins" : "is"} more than ${leewayWords(leeway)} later than “${label}”`;

/** Round LM-C270: " Since Oct 2025 it is 31% there, 8% before." */
const sinceText = ({ since, often }: OnPlan): ComparisonText[] => since && typeof since.of === "object" ? [` Since ${since.name.since ?? since.name.short} it is `, { b: `${Math.round(100 * since.shares[1])}%` }, " with ", { b: `${since.of.label} “${since.of.value}”` }, `, ${since.shares[0] ? `${Math.round(100 * since.shares[0])}%` : "never"} before.`] : since ? [` Since ${since.name.since ?? since.name.short} it is `, { b: `${Math.round(100 * since.shares[1])}%` }, `${since.of === "often" ? often!.label === BY ? " when they do it" : " there" : often ? " in all cases" : ""}, ${since.shares[0] ? `${Math.round(100 * since.shares[0])}%` : "never"} before.`] : [];

/** "“Wheels in” is more than 15 minutes later than its “Scheduled start” in 23% of the cases, typically 4 minutes after it. With Room “OR 3” that is 41%, with the others 17%." */
export function onPlanSentence(item: OnPlan, names: readonly string[]): ComparisonText[] {
  const { step, typical, lateBy: by, cases, late, often, some, days, then } = item, steps = then?.map((other) => `“${names[other]}”`) ?? [];
  if (item.far) return [`“${names[step]}” typically comes ${longDuration(typical)} after “${item.label}”. With `, { b: `${item.far.label} “${item.far.value}”` }, " it is ", { b: longDuration(item.far.typical) }, `, with the others ${afterPlan(item.far.others)}.`];
  const besides = item.alike?.map((other) => `“${names[other]}”`) ?? [], also = besides.length > 1 ? `${besides.slice(0, -1).join(", ")} and ${besides.at(-1)}` : besides[0];
  return [`“${names[step]}” ${lateWords(item)} in `, { b: shareText(late.length, cases) }, ` of the cases${some ? " that come to it" : ""}, typically ${by === undefined ? offWords(typical, days) : `by ${longDuration(by)}`}.`,
    ...(often ? [often.label === BY ? " Done by " : " With ", { b: often.label === BY ? often.value : oftenWords(often) }, ` that is ${shareText(often.late, often.of)}, ${often.label === BY ? "by" : "with"} the others ${shareText(often.lateOthers, often.others)}.`] : []), ...sinceText(item), ...(often ? withinText(often) : []),
    ...(steps.length ? [` Then ${steps.length > 1 ? `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}` : steps[0]} mostly ${steps.length > 1 ? "come" : "comes"} late too.`] : []), ...(also ? [` So ${besides.length > 1 ? "are" : "is"} ${also}, about as often.`] : [])];
}

export const onPlanCases = (item: OnPlan, names: readonly string[]): string => item.far ? `cases with ${item.far.label} “${item.far.value}” where “${names[item.step]}” comes more than ${longDuration(Math.max(DAY, item.far.others))} after “${item.label}”` : `cases where “${names[item.step]}” ${lateWords(item)}`;

export function onPlanTable(items: readonly OnPlan[], names: readonly string[]): SheetTable {
  return {
    name: "Planned and real times",
    columns: [{ header: "Planned" }, { header: "Step" }, { header: "Held to" }, { header: "Cases", kind: "count" }, { header: "Typically after the plan (hours, less than 0: before)", kind: "hours" }, { header: "The late ones typically by (hours)", kind: "hours" }, { header: "In time up to" }, { header: "Earlier", kind: "count" }, { header: "Later", kind: "count" }, { header: "Later most often with" }, ...(items.some(({ since }) => since) ? [{ header: "Since when" }] : [])],
    rows: items.map((item) => [item.label, names[item.step], item.begun ? "its start" : "its time", item.cases, item.typical / 3600, item.lateBy === undefined ? null : item.lateBy / 3600, item.days ? "the end of that day" : `${leewayWords(item.leeway)} after`, item.early, item.late.length,
      item.far ? `${item.far.label} “${item.far.value}”: ${longDuration(item.far.typical)}, the others ${afterPlan(item.far.others)}` : item.often ? `${item.often.label === BY ? item.often.value : oftenWords(item.often)}: ${shareText(item.often.late, item.often.of)}, the others ${shareText(item.often.lateOthers, item.often.others)}` : "", ...(items.some(({ since }) => since) ? [sinceText(item).map((run) => typeof run === "string" ? run : run.b).join("").trim()] : [])]),
  };
}
