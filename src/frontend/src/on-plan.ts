// Round LM-C268: when a step was planned for, and when it came.
//
// A theatre list has "Scheduled start" and "Wheels in", a flight its planned and its real departure, a field service the time a
// visit was agreed for. That operations begin late in one room, and that one specialty's run over what was planned for them, is
// what such a list is kept for, and nothing said it: planned starts were left out of the dates a case can be held to, and a
// target by a planned end asked whether the whole case was over by then. Here each planned time is held against the step that
// comes nearest to it, and it is said how many come late, and whose.

import type { CaseDate } from "./case-dates";
import { MET, MISSED, OPEN } from "./case-target";
import type { ComparisonText } from "./compare";
import { plannedColumnName } from "./csv-column-guess";
import type { FlatCases } from "./flat-cases";
import { stepsNamedLike } from "./attribute-breakdown";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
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
}

const MINUTE = 60, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Up to a quarter of an hour is on time where a day is planned by the hour, else a day; what mostly comes later than two weeks is not held to its plan. */
const LEEWAYS: readonly (readonly [typical: number, leeway: number])[] = [[6 * HOUR, 15 * MINUTE], [14 * DAY, DAY]];
/** The part of the cases with a planned time that must come to the step, and how many. */
const COME_TO_IT = 0.6, FEWEST = 50;
/** The part of the cases that must be late, and how many, for it to be told. */
const LATE = 0.05, FEWEST_LATE = 20;
/** Cases the nearest step is looked for in, spread over the log. */
const SAMPLED = 2000;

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

const plansOf = sharedSlices<OnPlan[]>();
/** The steps that have a planned time, where some come late; one for each planned column. */
export const onPlanSlices = (table: FlatCases): Slices<OnPlan[]> => plansOf(table, [], () => findPlans(table));

function* findPlans(table: FlatCases): Slices<OnPlan[]> {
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
    found.push({ label: date.label, step, begun, leeway, typical: middle(offs), cases: offs.length, early, late: Int32Array.from(late), often: mostOften({ met }, table) });
  }
  return found;
}

const leewayWords = (leeway: number) => leeway < HOUR ? `${leeway / MINUTE} minutes` : "a day";
/** "4 minutes after it", "at that time". */
const offWords = (typical: number) => Math.abs(typical) < MINUTE ? "at that time" : `${longDuration(Math.abs(typical))} ${typical < 0 ? "before" : "after"} it`;

/** "“Wheels in” is more than 15 minutes later than its “Scheduled start” in 23% of the cases, typically 4 minutes after it. With Room “OR 3” that is 41%, with the others 17%." */
export function onPlanSentence({ label, step, begun, leeway, typical, cases, late, often }: OnPlan, names: readonly string[]): ComparisonText[] {
  return [`“${names[step]}” ${begun ? "begins" : "is"} more than ${leewayWords(leeway)} later than “${label}” in `, { b: shareText(late.length, cases) }, ` of the cases, typically ${offWords(typical)}.`,
    ...(often ? [" With ", { b: `${often.label} “${often.value}”` }, ` that is ${shareText(often.late, often.of)}, with the others ${shareText(often.lateOthers, often.others)}.`] : [])];
}

export const onPlanCases = ({ label, step, begun, leeway }: OnPlan, names: readonly string[]): string => `cases where “${names[step]}” ${begun ? "begins" : "is"} more than ${leewayWords(leeway)} later than “${label}”`;

export function onPlanTable(items: readonly OnPlan[], names: readonly string[]): SheetTable {
  return {
    name: "Planned and real times",
    columns: [{ header: "Planned" }, { header: "Step" }, { header: "Held to" }, { header: "Cases", kind: "count" }, { header: "Typically after the plan (hours, less than 0: before)", kind: "hours" }, { header: "In time up to" }, { header: "Earlier", kind: "count" }, { header: "Later", kind: "count" }, { header: "Later most often with" }],
    rows: items.map((item) => [item.label, names[item.step], item.begun ? "its start" : "its time", item.cases, item.typical / 3600, `${leewayWords(item.leeway)} after`, item.early, item.late.length,
      item.often ? `${item.often.label} “${item.often.value}”: ${shareText(item.often.late, item.often.of)}, the others ${shareText(item.often.lateOthers, item.often.others)}` : ""]),
  };
}
