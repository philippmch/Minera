// Round QF: a machine, room or tool after whose steps it takes longer, whatever the step, told in one line.
//
// "In short" asks each value of a column at each step, and of whole cases. A machine after which every wait is twice as long came out as "Cases with
// Machine “M03” on “Goods shipped” take longer", with a wait at another step as a second line, or, in a small log, not at all, as no single step has
// enough of its times. All its steps together say it (own-steps.ts), which Compare tells since round QE of whoever asks for the machine.

import { rowTest, tellingColumns, withoutInTime, type AttributeBreakdown, type AttributeValueRow, type DurationStandOut, type SpanMeasure } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import { codedColumn } from "./event-codes";
import type { FlatCases } from "./flat-cases";
import { cellIn, stepsIn } from "./lean-cases";
import { ownStepsSentence, ownStepsSlices, ownStepsTable, type OwnSteps } from "./own-steps";
import type { ReportText } from "./report";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export interface OwnStandOut {
  key: string;
  level: "event";
  /** "Machine “M03”". */
  label: string;
  value: string;
  row: AttributeValueRow;
  found: OwnSteps;
}

/** The ways to take longer that are asked of each value (own-steps.ts), and how many values are told of in all. */
const WAYS = 3, TOLD = 5;
/** The part of a value's steps that lie in another one for the two to be one thing. */
const WITHIN = 0.9;

/** What all the time beyond the others' comes to. */
export const timeLost = ({ found: { mean, others, times } }: Pick<OwnStandOut, "found">): number => (mean - others) * times;

/** The columns whose values change from step to step and are no word for how far a case has come. */
const asked = (columns: readonly AttributeBreakdown[], size: number): AttributeBreakdown[] => withoutInTime(tellingColumns(columns), size)
  .filter(({ key, level, perCase, dates, list, values }) => level === "event" && !perCase && !dates && !list && key !== "org:resource" && values.length > 1 && !values[0].band && !values[0].period && !values[0].picked && !saysOutcome(key));

/** Which of the column's rows an event's value is in, -1 without one. */
function placesOf(traces: readonly Trace[], { key, values }: AttributeBreakdown): (index: number, event: number) => number {
  const tests = values.map(rowTest), coded = codedColumn(traces, key), known = new Map<string, number>(), byCode: number[] = [-1];
  const read = (value: string | null | undefined): number => {
    if (!value) return -1;
    let place = known.get(value);
    if (place === undefined) known.set(value, place = tests.findIndex((test) => test(value)));
    return place;
  };
  return coded ? (index, event) => { const code = coded.codes[coded.starts[index] + event]; return byCode[code] ??= read(coded.texts[code - 1]); } : (index, event) => read(cellIn(traces[index], event, key));
}

/**
 * Round LM-C329: whether two values of a column are the two ends of one wait: a bag read again at another reader. "From “SCREENED” with Location
 * “HBS-L1” to doing it again it takes 1.3 minutes" and "… to doing it again with Location “HBS-L2” it takes 1.3 minutes" are the same times.
 */
const sameWait = (one: OwnStandOut, two: OwnStandOut): boolean => {
  const [a, b] = [one.found, two.found];
  return one.key === two.key && a.way !== b.way && a.way !== "work" && b.way !== "work" && Boolean(a.at && b.at) && a.at!.from === b.at!.from && a.at!.to === b.at!.to && Math.abs(a.at!.mean - b.at!.mean) <= ALIKE * Math.max(a.at!.mean, b.at!.mean);
};
/** The part two averages of the same times may be apart by, as a few of them have another value at one end. */
const ALIKE = 0.02;

/** The values at whose own steps it takes longer or shorter than at the same steps with others, where the rest of the same cases takes as usual: those that make most of a difference first. */
export function* ownStandOutSlices(table: FlatCases, traces: readonly Trace[], columns: readonly AttributeBreakdown[], measure: SpanMeasure): Slices<OwnStandOut[]> {
  const entries = asked(columns, traces.length), errors = errorsAmong(WAYS * entries.reduce((sum, { values }) => sum + values.length, 0)), out: OwnStandOut[] = [];
  for (const entry of entries) {
    const { key, values } = entry, groups = values.map(() => ({ holds: () => true }));
    for (const { group, found } of (yield* ownStepsSlices(table, traces, measure, groups, { errors, placeAt: placesOf(traces, entry), apart: true })) ?? []) {
      const row = values[group];
      out.push({ key, level: "event", label: `${key} “${row.label}”`, value: row.value, row, found });
    }
    yield;
  }
  out.sort((a, b) => Math.abs(timeLost(b)) - Math.abs(timeLost(a)));
  // Of a slow aisle not each of its shelves as well: a value nearly all of whose steps are of one told before it says the same.
  const told: { item: OwnStandOut; at: (index: number, event: number) => boolean }[] = [];
  for (const item of out) {
    const entry = entries.find(({ key }) => key === item.key)!, place = entry.values.indexOf(item.row), placeAt = placesOf(traces, entry), at = (index: number, event: number) => placeAt(index, event) === place;
    const both = told.map(() => 0);
    let own = 0;
    if (told.length) yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (let event = stepsIn(traces[index]).length - 1; event >= 0; event--) if (at(index, event)) { own++; told.forEach((other, number) => { if (other.at(index, event)) both[number]++; }); } });
    if (!both.some((count) => count >= WITHIN * own) && !told.some((other) => sameWait(other.item, item))) told.push({ item, at });
    if (told.length === TOLD) break;
  }
  return told.map(({ item }) => item);
}

/** Of whose cases take longer, those of a value at whose own steps it takes longer: "Cases with Machine “M03” on “Documents requested” take longer" five times, by the step it did, is that. */
export const withoutOwnLonger = (items: readonly DurationStandOut[], own: readonly OwnStandOut[]): DurationStandOut[] =>
  items.filter((item) => !isOwnLonger(item, own));

/** Whether a value that takes longer, or waits longer at one step, is one at whose own steps it takes longer. */
export const isOwnLonger = (item: Pick<DurationStandOut, "key" | "value" | "median" | "othersMedian">, own: readonly OwnStandOut[]): boolean =>
  item.median > item.othersMedian && own.some((one) => timeLost(one) > 0 && one.key === item.key && one.value === item.value);

/** "After a step with Machine “M03” the next one comes 8.5 days later on average, after the same steps with others 4.1 days later." */
export const ownStandOutSentence = ({ label, found }: OwnStandOut, started: boolean, names: readonly string[], duration: (seconds: number) => string): ReportText[] | null =>
  ownStepsSentence(found, `cases with ${label}`, null, started, names, duration);

/** The same as rows of a sheet. */
export const ownStandOutTable = (items: readonly OwnStandOut[], names: readonly string[]): SheetTable => ownStepsTable(items.map(({ key, row, found }) => ({ of: [key, row.label], found })), ["Column", "Value"], names, "hours");
