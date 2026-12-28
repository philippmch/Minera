// Round LM-C248: at which hours, or on which days, something takes another time since then.
//
// The laboratory of an emergency department takes three times as long at night since September, as nobody is there any
// more to look after the analyser; by day it is as quick as ever. "Since Sep 2025 cases typically spend 52 minutes working
// on “Lab analysis”, 45 before" was all that was said of it: true of no hour of the day, and too little to look into. Where
// a time changed at some hours or on some days and hardly at any others, it is told of those.
import type { SpanMeasure } from "./attribute-breakdown";
import { errorsAmong } from "./chance";
import type { FlatCases } from "./flat-cases";
import { clockDay, type LogClock } from "./log-clock";
import { FEWEST, type CasePeriods } from "./log-parts";
import { numberList, placeList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import { ascending, shareRanks } from "./sorted";
import { caseTimesWalk } from "./step-spans";
import { middleOf } from "./timing-overview";
import type { ValueChange } from "./value-changes";
import { dayOf, hourOf, type WeekWindow } from "./week-times";

/** The hours of the day or days of the week a time changed at, and the middle one then and otherwise, before and since. */
export interface ChangeHours { window: WeekWindow; inside: readonly [number, number]; outside: readonly [number, number]; }

const PLACES = { hour: 24, day: 7 } as const;
/** How long a stretch may be: at most two thirds of the day, and five days of the week; and at least three hours. */
const LONGEST = { hour: 16, day: 5 } as const, SHORTEST = { hour: 3, day: 1 } as const;
/** The part of the change there that there may be at other times; and how much wider it must be there than in all. */
const ELSEWHERE = 0.2, WIDER = 1.5;

/** The changed times with the hours or days most of the change lies in. */
export function* withHoursSlices(changes: readonly ValueChange[], table: FlatCases, { of }: CasePeriods, clock: LogClock, measure: SpanMeasure): Slices<ValueChange[]> {
  const out: ValueChange[] = [];
  for (const change of changes) { const hours = yield* hoursOf(change, table, of, clock, measure); out.push(hours ? { ...change, hours } : change); }
  return out;
}

function* hoursOf({ value, group, at, from: since, periods, median, started }: ValueChange, table: FlatCases, of: CasePeriods["of"], clock: LogClock, measure: SpanMeasure): Slices<ChangeHours | null> {
  if (value.kind !== "time") return null;
  const { offsets, steps, starts, ends } = table, walk = yield* caseTimesWalk(table, measure), times = numberList(), moments = numberList(), sides = placeList();
  yield* inChunks(table.ids.length, (lower, upper) => { for (let index = lower; index < upper; index++) {
    if (of[index] < 0 || !started && !periods[of[index]].usable || group && !group.holds(index)) continue;
    let spent = NaN;
    walk(index, (from, to, own) => { if (Number.isNaN(spent) && from === value.from && to === value.to) spent = own; });
    if (Number.isNaN(spent)) continue;
    // Placed by when the step began, or by when the one it is waited from was over.
    let place = offsets[index];
    while (place < offsets[index + 1] && steps[place] !== (value.from ?? value.to)) place++;
    if (place === offsets[index + 1]) continue;
    const moment = value.from === null && starts && !Number.isNaN(starts[place]) ? starts[place] : ends[place];
    if (Number.isNaN(moment)) continue;
    times.push(spent); moments.push(moment); sides.push(Number(started ? clockDay(clock, moment) >= since : of[index] >= at));
  } });
  const all = times.all(), when = moments.all(), side = sides.all();
  if (all.length < 4 * FEWEST) return null;
  yield;
  const ranks = shareRanks(all), longer = median[1] > median[0];
  let best: { window: WeekWindow; errors: number } | null = null;
  for (const unit of ["hour", "day"] as const) {
    const size = PLACES[unit], placeOf = unit === "hour" ? hourOf : dayOf, counts = new Float64Array(2 * size), sums = new Float64Array(2 * size);
    for (let one = 0; one < all.length; one++) { const cell = 2 * placeOf(clock, when[one]) + side[one]; counts[cell]++; sums[cell] += ranks[one]; }
    yield;
    const total = [0, 1].map((own) => { let cases = 0, sum = 0; for (let place = 0; place < size; place++) { cases += counts[2 * place + own]; sum += sums[2 * place + own]; } return [cases, sum]; });
    for (let from = 0; from < size; from++) {
      const held = [[0, 0], [0, 0]];
      for (let length = 1; length <= LONGEST[unit]; length++) {
        const place = 2 * ((from + length - 1) % size);
        for (const own of [0, 1]) { held[own][0] += counts[place + own]; held[own][1] += sums[place + own]; }
        const rest = [0, 1].map((own) => [total[own][0] - held[own][0], total[own][1] - held[own][1]]);
        if (length < SHORTEST[unit] || Math.min(held[0][0], held[1][0], rest[0][0], rest[1][0]) < FEWEST) continue;
        const gap = ([before, now]: number[][]) => now[1] / now[0] - before[1] / before[0], further = (gap(held) - gap(rest)) * (longer ? 1 : -1);
        // Ranks from 0 to 1 are spread with a variance of a twelfth.
        const errors = further / Math.sqrt((1 / held[0][0] + 1 / held[1][0] + 1 / rest[0][0] + 1 / rest[1][0]) / 12);
        if (!best || errors > best.errors) best = { window: { unit, from, length }, errors };
      }
    }
  }
  if (!best || best.errors < errorsAmong(24 * 14 + 7 * 5)) return null;
  const { window } = best, inside: number[][] = [[], []], outside: number[][] = [[], []], placeOf = window.unit === "hour" ? hourOf : dayOf, size = PLACES[window.unit as "hour" | "day"];
  for (let one = 0; one < all.length; one++) ((placeOf(clock, when[one]) - window.from + size) % size < window.length ? inside : outside)[side[one]].push(all[one]);
  yield;
  const [within, otherwise] = [inside, outside].map((sidesOf) => sidesOf.map((own) => middleOf(ascending(own))) as [number, number]), gap = (own: readonly [number, number]) => (own[1] - own[0]) * (longer ? 1 : -1);
  return gap(within) >= WIDER * Math.abs(median[1] - median[0]) && Math.abs(gap(otherwise)) <= ELSEWHERE * gap(within) ? { window, inside: within, outside: otherwise } : null;
}
