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

import type { CaseDate } from "./case-dates";
import { NO_VALUE, type CaseColumns } from "./case-columns";
import { MET, MISSED, OPEN } from "./case-target";
import type { ComparisonText, GroupName } from "./compare";
import { plannedColumnName } from "./csv-column-guess";
import type { FlatCases } from "./flat-cases";
import { stepsNamedLike } from "./attribute-breakdown";
import { changePoint } from "./group-overview";
import type { CasePeriods } from "./log-parts";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { stepPlanSlices, type StepPlan } from "./step-plans";
import { startNamed } from "./step-durations";
import { ascending } from "./sorted";
import { longDuration } from "./timing-overview";
import { mostOften, type LateWhy } from "./target-late";

export interface OnPlan {
  /** The planned column's name, and the step held against it: when it `begun`, or was done. */
  label: string;
  step: number;
  begun: boolean;
  /** Seconds after the plan that are still in time. */
  leeway: number;
  /** Seconds after (less than 0: before) the plan, of half the cases at most. */
  typical: number;
  /** Cases with both times, those more than the leeway before the plan, and the places of those after it. */
  cases: number;
  early: number;
  late: Int32Array;
  /** The value whose cases are late most often. */
  often: LateWhy["often"];
  /** Round LM-C270: the period since which it is late more, or less, often: with the value above alone (`of`: "often"), or in all cases; the shares before and since. */
  since?: { name: GroupName; of: "often" | "all"; shares: readonly [number, number] };
  /** Round LM-C269: each step has a planned time of its own, on its row. */
  own?: true;
  /** Planned are days: late is what comes after them. */
  days?: true;
  /** The steps that are late too in most of the cases where this one is, and hardly else. */
  then?: readonly number[];
  /** Not all cases come to the step. */
  some?: true;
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
const BY = "\u0000who did it";
/** Cases the nearest step is looked for in, spread over the log. */
const SAMPLED = 2000;

/** A plan for when a step is done, not for when it begins. */
const END_NAMED = /end|finish|complet|due|deadline|until|\bby\b|fertig|ende|fällig|frist|échéance|fin\b|vencim/iu;

const middle = (numbers: number[]) => { const sorted = ascending(numbers); return sorted[Math.ceil(0.5 * sorted.length) - 1]; };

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

/** The step whose times lie nearest to the planned ones, by name where the column's says which one it is. */
function* nearestStep(table: FlatCases, { label, at }: CaseDate): Slices<{ step: number; begun: boolean; apart: number } | null> {
  const { names, offsets, steps, ends, starts } = table, size = table.ids.length, like = stepsNamedLike(label, names), stride = Math.max(1, size / SAMPLED);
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
      if (!Number.isNaN(ends[event])) apart[2 * step].push(Math.abs(ends[event] - planned) / 1000);
      if (starts && !Number.isNaN(starts[event])) apart[2 * step + 1].push(Math.abs(starts[event] - planned) / 1000);
    }
  }
  yield;
  let best: { step: number; begun: boolean; apart: number } | null = null;
  apart.forEach((own, place) => {
    if (!own.length || own.length < COME_TO_IT * dated) return;
    const typical = middle(own);
    if (!best || typical < best.apart) best = { step: place >> 1, begun: place % 2 === 1, apart: typical };
  });
  return best;
}

/** Whether every case is late: of those a filter kept because they are, that is no news. */
export const onlyLate = ({ late, cases }: OnPlan): boolean => late.length === cases;

/** Of a change where one value is late most often, how much of it there may be among the others for it to be told of that value alone. */
const ELSEWHERE = 0.25;
const moreOrLess = (before: number, since: number) => Math.abs(since - before) >= Math.max(0.05, 0.25 * Math.min(before, since));

/** Since when a step comes late more or less often: with the value that has it most, where the others go on as before, or in all cases. */
function sinceWhen(met: ArrayLike<number>, often: OnPlan["often"], columns: CaseColumns | undefined, when: CasePeriods | null): Pick<OnPlan, "since"> {
  if (!when) return {};
  const column = often && [...columns?.values() ?? []].find(({ label }) => label === often.label), place = column ? column.values.indexOf(often!.value) : -1, wide = when.periods.length;
  /** Cases by period, and how many of them are late: with the value, and the others. */
  const cases = [new Array<number>(wide).fill(0), new Array<number>(wide).fill(0)], late = [new Array<number>(wide).fill(0), new Array<number>(wide).fill(0)];
  for (let index = 0; index < met.length; index++) {
    const period = when.of[index], side = column && place >= 0 && column.of[index] === place ? 0 : 1;
    if (period < 0 || met[index] !== MET && met[index] !== MISSED) continue;
    cases[side][period]++;
    if (met[index] === MISSED) late[side][period]++;
  }
  const both = (counts: number[][]) => counts[0].map((count, at) => count + counts[1][at]), share = (from: number, to: number) => { const sum = (counts: number[]) => counts.slice(from, to).reduce((all, count) => all + count, 0); return sum(late[1]) / sum(cases[1]); };
  const own = place >= 0 ? changePoint(cases[0], late[0], late[0], 4, moreOrLess) : null;
  if (own) {
    const gap = own.mean[1] - own.mean[0], others = share(own.at, wide) - share(0, own.at);
    if (others * Math.sign(gap) <= ELSEWHERE * Math.abs(gap)) return { since: { name: when.periods[own.at].name, of: "often", shares: own.mean } };
  }
  const all = changePoint(both(cases), both(late), both(late), 4, moreOrLess);
  return all ? { since: { name: when.periods[all.at].name, of: "all", shares: all.mean } } : {};
}

const plansOf = sharedSlices<OnPlan[]>();
/** The steps that have a planned time, where some come late; one for each planned column. `when`: the periods the cases started in, to say since when. */
export const onPlanSlices = (table: FlatCases, when: CasePeriods | null = null): Slices<OnPlan[]> => plansOf(table, [when], () => findPlans(table, when));

function* findPlans(table: FlatCases, when: CasePeriods | null): Slices<OnPlan[]> {
  const found: OnPlan[] = [], size = table.ids.length;
  for (const date of table.dates?.values() ?? []) {
    // Of a day alone nobody can say whether nine o'clock was late.
    if (date.days || !plannedColumnName(date.label)) continue;
    const near = yield* nearestStep(table, date), leeway = near && LEEWAYS.find(([typical]) => near.apart <= typical)?.[1];
    if (!near || leeway === undefined || leeway === null || found.some(({ step, begun }) => step === near.step && begun === near.begun)) continue;
    const { step, begun } = near, met = new Int8Array(size).fill(OPEN), offs: number[] = [], late: number[] = [];
    let early = 0;
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        const off = (firstTime(table, index, step, begun) - date.at[index]) / 1000;
        if (Number.isNaN(off)) continue;
        offs.push(off);
        met[index] = off > leeway ? MISSED : MET;
        if (off > leeway) late.push(index); else if (off < -leeway) early++;
      }
    });
    if (offs.length < FEWEST || late.length < Math.max(FEWEST_LATE, LATE * offs.length)) continue;
    const often = mostOften({ met }, table);
    found.push({ label: date.label, step, begun, leeway, typical: middle(offs), cases: offs.length, early, late: Int32Array.from(late), often, ...sinceWhen(met, often, table.columns, when) });
  }
  for (const plan of yield* stepPlanSlices(table)) found.push(...yield* ownPlans(table, plan, when));
  return found;
}

/** The people who did each of these steps (its place in the flat cases, -1 for none), as one more column of the cases. */
function withPeople({ columns, people }: FlatCases, places: Int32Array): CaseColumns {
  const all = new Map(columns);
  if (!people || people.names.length > MOST_PEOPLE) return all;
  const of = Uint8Array.from(places, (place) => place < 0 || people.of[place] < 0 ? NO_VALUE : people.of[place]);
  // Where the same one always does it nobody else can be held against them.
  if (new Set(of.filter((place) => place !== NO_VALUE)).size > 1) all.set(BY, { label: BY, values: people.spelled ?? people.names, of, tells: true });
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
  /** Where each case first comes to each step. */
  const firsts = names.map(() => new Int32Array(size).fill(-1));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    if (Number.isNaN(planned[at]) || Number.isNaN(begun ? starts![at] : ends[at]) || firsts[steps[at]][index] >= 0) continue;
    firsts[steps[at]][index] = at;
  } });
  const found: OnPlan[] = [], states: Int8Array[] = [];
  for (const [step, places] of firsts.entries()) {
    yield;
    const offs = Array.from(places).flatMap((at) => at < 0 ? [] : [offOf(at, begun)]);
    if (offs.length < FEWEST) continue;
    const apart = middle(offs.map(Math.abs)), leeway = days ? 0 : LEEWAYS.find(([typical]) => apart <= typical)?.[1];
    if (leeway === undefined || apart > LEEWAYS.at(-1)![0]) continue;
    const met = Int8Array.from(places, (at) => at < 0 ? OPEN : offOf(at, begun) > leeway ? MISSED : MET), late = Int32Array.from(met.keys()).filter((index) => met[index] === MISSED);
    const quiet = late.length < Math.max(FEWEST_LATE, LATE * offs.length), columns = withPeople(table, places), often = quiet ? null : mostOften({ met }, { ...table, columns });
    found.push({ label, step, begun, leeway, typical: middle(offs), cases: offs.length, early: offs.filter((off) => off < -leeway).length, late, often, ...(quiet ? {} : sinceWhen(met, often, columns, when)), own: true, ...(offs.length < NEARLY_ALL * size ? { some: true as const } : {}), ...(days ? { days } : {}), ...(quiet ? { quiet } : {}) });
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
/** "4 minutes after it", "at that time". */
const offWords = (typical: number, days?: boolean) => Math.abs(typical) < MINUTE ? days ? "on that day" : "at that time" : `${longDuration(Math.abs(typical))} ${typical < 0 ? "before" : "after"} it`;
/** "is more than 15 minutes later than “Scheduled start”", "is done after its “Due date”". */
const lateWords = ({ label, begun, leeway, own, days }: OnPlan) => days ? `${begun ? "begins" : "is done"} after ${own ? "its " : ""}“${label}”` : `${begun ? "begins" : "is"} more than ${leewayWords(leeway)} later than “${label}”`;

/** Round LM-C270: " Since Oct 2025 it is 31% there, 8% before." */
const sinceText = ({ since, often }: OnPlan): ComparisonText[] => since ? [` Since ${since.name.since ?? since.name.short} it is `, { b: `${Math.round(100 * since.shares[1])}%` }, `${since.of === "often" ? often!.label === BY ? " when they do it" : " there" : often ? " in all cases" : ""}, ${since.shares[0] ? `${Math.round(100 * since.shares[0])}%` : "never"} before.`] : [];

/** "“Wheels in” is more than 15 minutes later than its “Scheduled start” in 23% of the cases, typically 4 minutes after it. With Room “OR 3” that is 41%, with the others 17%." */
export function onPlanSentence(item: OnPlan, names: readonly string[]): ComparisonText[] {
  const { step, typical, cases, late, often, some, days, then } = item, steps = then?.map((other) => `“${names[other]}”`) ?? [];
  return [`“${names[step]}” ${lateWords(item)} in `, { b: shareText(late.length, cases) }, ` of the cases${some ? " that come to it" : ""}, typically ${offWords(typical, days)}.`,
    ...(often ? [often.label === BY ? " Done by " : " With ", { b: often.label === BY ? often.value : `${often.label} “${often.value}”` }, ` that is ${shareText(often.late, often.of)}, ${often.label === BY ? "by" : "with"} the others ${shareText(often.lateOthers, often.others)}.`] : []), ...sinceText(item),
    ...(steps.length ? [` Then ${steps.length > 1 ? `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}` : steps[0]} mostly ${steps.length > 1 ? "come" : "comes"} late too.`] : [])];
}

export const onPlanCases = (item: OnPlan, names: readonly string[]): string => `cases where “${names[item.step]}” ${lateWords(item)}`;

export function onPlanTable(items: readonly OnPlan[], names: readonly string[]): SheetTable {
  return {
    name: "Planned and real times",
    columns: [{ header: "Planned" }, { header: "Step" }, { header: "Held to" }, { header: "Cases", kind: "count" }, { header: "Typically after the plan (hours, less than 0: before)", kind: "hours" }, { header: "In time up to" }, { header: "Earlier", kind: "count" }, { header: "Later", kind: "count" }, { header: "Later most often with" }, ...(items.some(({ since }) => since) ? [{ header: "Since when" }] : [])],
    rows: items.map((item) => [item.label, names[item.step], item.begun ? "its start" : "its time", item.cases, item.typical / 3600, item.days ? "the end of that day" : `${leewayWords(item.leeway)} after`, item.early, item.late.length,
      item.often ? `${item.often.label === BY ? item.often.value : `${item.often.label} “${item.often.value}”`}: ${shareText(item.often.late, item.often.of)}, the others ${shareText(item.often.lateOthers, item.often.others)}` : "", ...(items.some(({ since }) => since) ? [sinceText(item).map((run) => typeof run === "string" ? run : run.b).join("").trim()] : [])]),
  };
}
