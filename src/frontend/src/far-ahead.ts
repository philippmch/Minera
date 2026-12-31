// Round LM-C275: how far ahead a case began of a day it names, and what goes with it.
//
// A hotel's bookings hold the day of the arrival, orders the day they are wanted for, appointments the day they were given. Whoever
// books three months ahead changes the dates four times as often, and what is ordered for the day after tomorrow comes late: neither
// was told, as the log has two dates and no column with the days between them. Dates were read by the month they lie in ("Cases with
// Arrival in October take longer"), which says something of the season alone. Here the days from a case's first step to its date
// are counted, and the number of days is looked for from which on (or below which) more of the cases come to a step, or come late.
import { kindColumns, NO_VALUE, type CaseColumn } from "./case-columns";
import { beyondLuck, errorsAmong, fewestOf } from "./chance";
import type { ComparisonText } from "./compare";
import { plannedColumnName } from "./csv-column-guess";
import type { OnPlan } from "./on-plan";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { deadlineName, stepsNamedLike } from "./attribute-breakdown";

export interface FarAhead {
  /** The date's name, and the step the days are counted from; null where the cases begin with different ones. */
  label: string;
  first: number | null;
  /** Days from there on; `below`: it is those with fewer. */
  days: number;
  below: boolean;
  /** The step more of them come to; `late`: more of them come to it (or, for null, end) after the date. */
  step: number | null;
  late: boolean;
  held: number;
  cases: number;
  othersHeld: number;
  others: number;
  /** Places of the cases on that side, with or without the step. */
  ids: Int32Array;
}

/** The numbers of days looked at. */
const DAYS = [1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90, 120, 180, 365] as const;
const DAY = 86_400_000;
/** How far apart both sides are, and how many times as often. */
const GAP = 0.15, TIMES = 2;
/** The part of the cases with a date that must hold it before the log ends, and that begin with the same step for it to be named. */
const ENOUGH = 0.5, SAME_FIRST = 0.9;
const MOST_TOLD = 2;
/** Cases with a late deadline that have not done a step, and others that have, at most, for the step to be what put it off. */
const MOVED_IT = 0.05;
/** Round LM-C324: a rare one of the others has the step and a date it moved by less: all of the one side and one in twenty of the other are the step's doing as well. */
const MOVED_LESS = 0.05;
/** Cases read to see what a date is counted from, the numbers of days that make up nearly all of them where it is, and the part of them that is; and the part with a step on the day itself for it to be a day agreed on. */
const READ = 2000, TERMS = 4, BY_TERMS = 0.8, ON_THE_DAY = 0.5;
/** Of how much further apart they are, the part that must be left within each kind of cases; findings of a date held against that. */
const STAYS = 0.5, LOOKED_AT = 3;

/** `plans`: the steps held against a planned time (on-plan.ts), as of them it is known which cases were late. */
export function* farAheadSlices({ table, running, later, end }: LogCases, plans: readonly OnPlan[]): Slices<FarAhead[]> {
  const { dates, names, offsets, steps, ends } = table, size = table.ids.length, found: (FarAhead & { weight: number })[] = [];
  if (!dates?.size) return [];
  const kinds = kindColumns(table.columns, table.people?.names ?? []).filter(({ tells }) => tells);
  let looked = 0;
  for (const { label, at, each } of dates.values()) {
    // Round LM-C317: "37% of the cases whose “Due Date” is 7 days or more after their first step go through “Rejected”, none of the others": who is asked again has a later one.
    if (each) continue;
    // The days ahead of each case, -1 where they are not known or what comes of it is not yet.
    const ahead = new Int32Array(size).fill(-1), begins = new Int32Array(names.length);
    let dated = 0, known = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (Number.isNaN(at[index])) continue;
      let first = offsets[index];
      while (first < offsets[index + 1] && Number.isNaN(ends[first])) first++;
      if (first >= offsets[index + 1]) continue;
      dated++;
      // Of what is meant for next year only what was called off is over: those whose day has come are asked.
      if (at[index] > end || running[index] || (later?.[index] ?? 0) >= 0.5) continue;
      const days = Math.floor((at[index] - ends[first]) / DAY);
      if (days < 0) continue;
      ahead[index] = days; begins[steps[first]]++; known++;
    } });
    if (known < ENOUGH * dated || known < 2 * fewestOf(size)) continue;
    if ((yield* countedFromLater(table, at, ahead)) || (yield* isAStepsTime(table, label, at, ahead))) continue;
    const fewest = fewestOf(known), counts = DAYS.map((days) => { let cases = 0; for (const own of ahead) if (own >= days) cases++; return cases; });
    const asked = DAYS.flatMap((days, place) => counts[place] >= fewest && known - counts[place] >= fewest ? [{ days, place }] : []);
    if (!asked.length) continue;
    const most = begins.indexOf(Math.max(...begins)), first = begins[most] >= SAME_FIRST * known ? most : null;
    // How many of the cases with so many days or more come to each step, and are late for each plan.
    const plan = plans.filter((item) => item.label === label && !item.own), wide = names.length + plan.length, held = asked.map(() => new Int32Array(wide)), all = new Int32Array(wide), seen = new Int32Array(names.length).fill(-1);
    const late = plan.map((item) => { const mark = new Uint8Array(size); for (const index of item.late) mark[index] = 1; return mark; });
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const own = ahead[index];
      if (own < 0) continue;
      const count = (what: number) => { all[what]++; for (let place = 0; place < asked.length && own >= asked[place].days; place++) held[place][what]++; };
      for (let event = offsets[index]; event < offsets[index + 1]; event++) if (seen[steps[event]] !== index) { seen[steps[event]] = index; count(steps[event]); }
      late.forEach((mark, place) => { if (mark[index]) count(names.length + place); });
    } });
    const best: (FarAhead & { weight: number })[] = [], like = stepsNamedLike(label, names);
    for (let what = 0; what < wide; what++) {
      // A step nearly all or hardly any come to is no difference.
      if (all[what] < 12 || known - all[what] < 12) continue;
      let top: (FarAhead & { weight: number }) | null = null;
      for (const [turn, { days, place }] of asked.entries()) {
        looked++;
        const cases = counts[place], others = known - cases, more = held[turn][what], fewer = all[what] - more, share = more / cases, beside = fewer / others, below = beside > share;
        if (Math.abs(share - beside) < GAP || Math.max(share, beside) < TIMES * Math.min(share, beside)) continue;
        const mean = all[what] / known, weight = Math.abs(share - beside) / Math.sqrt(mean * (1 - mean) * (1 / cases + 1 / others));
        if (top && weight <= top.weight) continue;
        // Round LM-C329: "Scheduled Start" of a work order as well, which is set anew once an estimate was asked for.
        // Round LM-C320: "100% of the cases whose “Uiterste beslisdatum” is 60 days or more after “Aanvraag ontvangen” go through “Beslistermijn verlengd”, none of the others": the step moved the date.
        if (!below && what < names.length && share >= 1 - MOVED_IT && beside <= MOVED_LESS && (deadlineName(label) || plannedColumnName(label))) { top = null; break; }
        const isLate = what >= names.length;
        top = { label, first, days, below, step: isLate ? plan[what - names.length].step : what, late: isLate, weight, ids: new Int32Array(0),
          ...(below ? { held: fewer, cases: others, othersHeld: more, others: cases } : { held: more, cases, othersHeld: fewer, others }) };
      }
      // That fewer of those booked long ahead arrive is that more of them are called off: of the step the date is for it is not told.
      // Round LM-C289: a rare one that shares a word with the date is not that step: hearings asked for four days before the “Data da audiência” are put off ("Audiência adiada") six times as often.
      if (top && !(like?.[what] && !top.late && 2 * all[what] > known)) best.push(top);
    }
    // What one borrower's loans need, a licence first and more time to come back, is told of the borrower.
    const does = ({ step, late: isLate }: FarAhead): Uint8Array => {
      const mark = new Uint8Array(size);
      if (isLate) return late[plan.findIndex((item) => item.step === step)];
      for (let index = 0; index < size; index++) for (let event = offsets[index]; event < offsets[index + 1] && !mark[index]; event++) if (steps[event] === step) mark[index] = 1;
      return mark;
    };
    yield;
    const strongest = best.sort((a, b) => Number(b.late) - Number(a.late) || b.weight - a.weight).slice(0, LOOKED_AT).find((item) => { const mark = does(item); return kinds.every((column) => staysWithin(column, ahead, item, mark)); });
    if (strongest) { const { days, below } = strongest; found.push({ ...strongest, ids: Int32Array.from(Array.from(ahead.keys()).filter((index) => ahead[index] >= 0 && ahead[index] < days === below)) }); }
  }
  const errors = errorsAmong(looked);
  // Round LM-C319: leave asked for shortly before its first day is as near to its last one: the step is told of with the date that says more.
  return found.sort((a, b) => b.weight - a.weight).filter(({ held, cases, othersHeld, others }) => beyondLuck(held, cases, othersHeld, others, errors)).filter((item, at, all) => item.late || !all.slice(0, at).some((other) => !other.late && other.step === item.step && other.below === item.below)).slice(0, MOST_TOLD).map(({ weight: _, ...item }) => item);
}

/**
 * Round LM-C279: whether a date was set by a later step: an invoice is due 30 days after it was sent, a loan is due back 60, 90 or 120 days after it
 * arrived. How far such a date lies from the case's first step says only how long it took to get there, and what goes with it: "68% of the cases
 * whose “Due back” is 180 days or more after “Requested” go through “Indemnity granted”", for which they had waited.
 */
function* countedFromLater({ offsets, steps, ends, names, ids }: LogCases["table"], at: Float64Array, ahead: Int32Array): Slices<boolean> {
  const stride = Math.max(1, Math.floor(ids.length / READ)), days = names.map(() => new Map<number, number>()), seen = new Int32Array(names.length).fill(-1), first = new Map<number, number>();
  let cases = 0;
  yield* inChunks(Math.ceil(ids.length / stride), (from, to) => { for (let place = from; place < to; place++) {
    const index = place * stride;
    if (ahead[index] < 0) continue;
    cases++;
    let begun = false;
    for (let event = offsets[index]; event < offsets[index + 1]; event++) {
      if (Number.isNaN(ends[event]) || seen[steps[event]] === index) continue;
      seen[steps[event]] = index;
      const far = Math.round((at[index] - ends[event]) / DAY), own = begun ? days[steps[event]] : first;
      own.set(far, (own.get(far) ?? 0) + 1);
      begun = true;
    }
  } });
  const byTerms = (own: ReadonlyMap<number, number>) => [...own.values()].sort((a, b) => b - a).slice(0, TERMS).reduce((sum, count) => sum + count, 0) >= BY_TERMS * cases;
  // An arrival is no such date: the guests come on that day, and a reminder sent three days before goes by it.
  if (days.some((own) => (own.get(0) ?? 0) + (own.get(-1) ?? 0) >= ON_THE_DAY * cases)) return false;
  return cases > 0 && !byTerms(first) && days.some(byTerms);
}

/** How near a date and a step's time are where one was written down with the other (ms), and the part of the cases with a time of day where they are. */
const AT_ONCE = 60_000, IS_THE_STEP = 0.5;
/**
 * Round LM-C308: whether a date is when a later step was done: a ticket's "resolved_at" beside its step "Resolved". How far off it lies says how long the
 * case took, and "71% of the cases whose “resolved_at” is 3 days or more after “New” go through “Awaiting User Info”" was told as how far ahead they began.
 * Only of dates with a time of day that are called as the step is: guests come on the day of their arrival, and a hearing is held at the "Data da audiência".
 */
function* isAStepsTime({ offsets, steps, ends, ids, names }: LogCases["table"], label: string, at: Float64Array, ahead: Int32Array): Slices<boolean> {
  const word = (text: string) => text.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s-]+/g, " ").trim().toLowerCase(), called = word(label).replace(/ (?:at|on|date|time|datetime|timestamp|am|le|el|op|em|il)$/, ""), own = names.findIndex((name) => word(name) === called);
  if (own < 0) return false;
  const stride = Math.max(1, Math.floor(ids.length / READ)), times = new Set<number>();
  let cases = 0, same = 0;
  yield* inChunks(Math.ceil(ids.length / stride), (from, to) => { for (let place = from; place < to; place++) {
    const index = place * stride;
    if (ahead[index] < 0) continue;
    cases++; times.add(((at[index] % DAY) + DAY) % DAY);
    for (let event = offsets[index] + 1; event < offsets[index + 1]; event++) if (steps[event] === own && Math.abs(ends[event] - at[index]) <= AT_ONCE) { same++; break; }
  } });
  return times.size > 2 && same >= IS_THE_STEP * cases;
}

/** Whether both sides are still apart, by half as much at least, among cases with the same value of a column. */
export function staysWithin({ of, values }: CaseColumn, ahead: Int32Array, { days, below, held, cases, othersHeld, others }: Pick<FarAhead, "days" | "below" | "held" | "cases" | "othersHeld" | "others">, does: Uint8Array): boolean {
  const own = new Float64Array(4 * values.length);
  let gap = 0, weights = 0;
  for (let index = 0; index < ahead.length; index++) if (ahead[index] >= 0 && of[index] !== NO_VALUE) { const cell = 4 * of[index] + (ahead[index] < days === below ? 0 : 2); own[cell]++; own[cell + 1] += does[index]; }
  for (let at = 0; at < own.length; at += 4) if (own[at] && own[at + 2]) { const weight = own[at] * own[at + 2] / (own[at] + own[at + 2]); gap += weight * (own[at + 1] / own[at] - own[at + 3] / own[at + 2]); weights += weight; }
  return !weights || gap / weights >= STAYS * (held / cases - othersHeld / others);
}

const daysWords = ({ days, below }: Pick<FarAhead, "days" | "below">) => below ? days === 1 ? "is on the same day as" : `is less than ${days} days after` : `is ${days} ${days === 1 ? "day" : "days"} or more after`;
/** "whose Arrival is 90 days or more after “Booked”". */
const whose = (item: FarAhead, names: readonly string[]): string => `whose “${item.label}” ${daysWords(item)} ${item.first === null ? "their first step" : `“${names[item.first]}”`}`;
/** "45% of the cases whose Arrival is 90 days or more after “Booked” go through “Dates changed”, 11% of the others." */
export function farAheadSentence(item: FarAhead, names: readonly string[]): ComparisonText[] {
  const { step, late, held, cases, othersHeld, others } = item;
  return [{ b: `${shareText(held, cases)} of the cases ${whose(item, names)}` }, late ? " come late" : " go through ", ...(late ? step === null ? [] : [` to “${names[step]}”`] : [{ b: `“${names[step!]}”` }]), `, ${othersHeld ? shareText(othersHeld, others) : "none"} of the others.`];
}
export const farAheadCases = (item: FarAhead, names: readonly string[]): string => `cases ${whose(item, names)}`;

