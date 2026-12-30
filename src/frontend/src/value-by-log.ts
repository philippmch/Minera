// Round QX: of several logs side by side: whose cases take longer in some of them than in the others.
//
// "Every log, side by side" says which quarter was slow, but not that it was Poland alone: with a third of the cases there the quarter's
// average hardly moves. Here the cases of each value of a column are held against the other cases of the same log, and those told whose
// distance from them is another one since one of the logs ("Since q3.csv cases with Country “PL” take 4 days longer than the others") or,
// of logs that stand beside each other, in one of them. What changed for all of a log's cases makes no such difference.
import { saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices } from "./case-groups";
import { kindColumns, NO_VALUE } from "./case-columns";
import { errorsAmong } from "./chance";
import { compareSlices, reasonsText, texts, type CaseSides, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import type { SheetTable } from "./sheet-export";
import { hours } from "./sheet-export";
import { inChunks, type Slices } from "./slices";

/** Of the log's column `column`, the cases with `value`, by how much longer they take than the others of the same log. */
export interface ValueByLog {
  column: string; value: string;
  /** Of each log: its cases with the value, and their average less that of the others (seconds, NaN where either has none). */ logs: readonly { cases: number; gap: number }[];
  /** The log it is another since, of logs that follow each other, or in which it is. */ at: number;
  /** Their average less that of the others there, and in the logs before it (or in all the others). */ gap: readonly [there: number, otherwise: number];
  /** At what they spend more or less than the others there. */ reasons: readonly { from: number | null; to: number; gap: number }[];
}

/** Round QY: what was found of two logs, `logs` their names in the order of the figures; `follow`: the second is the later one. */
export interface KindsByLog { found: readonly ValueByLog[]; logs: readonly string[]; follow: boolean; }

/** Cases with the value, and without it, on either side at least; values of a column at most. */
const FEWEST = 15, MOST_VALUES = 60;
/** Told at most. */
const TOLD = 3;
/** By what part of an average case the distance must have changed. */
const WIDE = 0.1;
/** Two values that hold so nearly the same cases are one finding. */
const SAME_CASES = 0.8;

/** `sides`: each case's log, counted from 1, 0 for one not asked; `follow`: the logs are in the order of their time. */
export function* valuesByLogSlices(table: FlatCases, sides: CaseSides, many: number, follow: boolean, measure: SpanMeasure, running: Uint8Array): Slices<ValueByLog[]> {
  const size = table.ids.length, { seconds } = yield* caseSpanSlices(table, measure), columns = kindColumns(table.columns, []).filter(({ tells, late, values }) => tells && !late && values.length <= MOST_VALUES);
  // Of each log, and of each value's cases in it: how many, and the sums and squares of how far they are from the log's average.
  const all = new Float64Array(3 * many), counted = (index: number) => sides[index] > 0 && !Number.isNaN(seconds[index]);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (counted(index)) { const at = 3 * (sides[index] - 1); all[at]++; all[at + 1] += seconds[index]; } });
  const mean = Array.from({ length: many }, (_, log) => all[3 * log + 1] / all[3 * log]), whole = mean.reduce((sum, _, log) => sum + all[3 * log + 1], 0) / mean.reduce((sum, _, log) => sum + all[3 * log], 0);
  if (!(whole > 0)) return [];
  const splits = follow ? many - 1 : many, isThere = (log: number, split: number) => follow ? log > split : log === split, least = Math.max(leastGap(table), WIDE * whole);
  const looked = columns.reduce((sum, { values }) => sum + values.length, 0) * splits, errors = errorsAmong(looked), found: { place: number; value: number; split: number; gap: [number, number]; clear: number; logs: ValueByLog["logs"] }[] = [];
  for (const [place, { values, of }] of columns.entries()) {
    const own = new Float64Array(3 * many * values.length), known = new Float64Array(3 * many);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (counted(index) && of[index] !== NO_VALUE) {
      const log = sides[index] - 1, off = seconds[index] - mean[log];
      for (const [into, at] of [[own, 3 * (of[index] * many + log)], [known, 3 * log]] as const) { into[at]++; into[at + 1] += off; into[at + 2] += off * off; }
    } });
    let best: (typeof found)[number] | null = null;
    for (let value = 0; value < values.length; value++) {
      if (saysNothing(values[value])) continue;
      const figures = (part: 0 | 1 | 2, others: boolean, taken: (log: number) => boolean) => { let sum = 0; for (let log = 0; log < many; log++) if (taken(log)) { const mine = own[3 * (value * many + log) + part]; sum += others ? known[3 * log + part] - mine : mine; } return sum; };
      const gapOf = (taken: (log: number) => boolean) => {
        const [a, b] = [false, true].map((others) => { const cases = figures(0, others, taken), average = figures(1, others, taken) / cases; return { cases, average, error: Math.max(0, figures(2, others, taken) / cases - average * average) / cases }; });
        // Of few cases a slow one or two make the average, and their own spread does not show it: that of all of them counts then.
        const both = a.cases + b.cases, average = (figures(1, false, taken) + figures(1, true, taken)) / both, pooled = Math.max(0, (figures(2, false, taken) + figures(2, true, taken)) / both - average * average) * (1 / a.cases + 1 / b.cases);
        return { gap: a.average - b.average, error: Math.max(a.error + b.error, pooled), fewest: Math.min(a.cases, b.cases) };
      };
      for (let split = 0; split < splits; split++) {
        const there = gapOf((log) => isThere(log, split)), rest = gapOf((log) => !isThere(log, split));
        if (Math.min(there.fewest, rest.fewest) < FEWEST || !(Math.abs(there.gap - rest.gap) >= least)) continue;
        const clear = Math.abs(there.gap - rest.gap) / Math.sqrt(there.error + rest.error);
        if (clear >= errors && clear > (best?.clear ?? 0)) best = { place, value, split, gap: [there.gap, rest.gap], clear, logs: mean.map((_, log) => ({ cases: own[3 * (value * many + log)], gap: gapOf((one) => one === log).gap })) };
      }
    }
    if (best) found.push(best);
    yield;
  }
  found.sort((a, b) => b.clear - a.clear);
  const told: ValueByLog[] = [], held: { place: number; value: number }[] = [];
  for (const { place, value, split, gap, logs } of found) {
    if (told.length === TOLD) break;
    const { of, label, values } = columns[place];
    let own = 0; const both = held.map(() => 0), theirs = held.map(() => 0);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (counted(index)) { const mine = of[index] === value; if (mine) own++; held.forEach((other, at) => { if (columns[other.place].of[index] === other.value) { theirs[at]++; if (mine) both[at]++; } }); } });
    if (both.some((cases, at) => cases >= SAME_CASES * Math.min(own, theirs[at]))) continue;
    held.push({ place, value });
    // Where they are further from the others, there it is to be said at what.
    const further = Math.abs(gap[0]) >= Math.abs(gap[1]), sidesOf = new Uint8Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (counted(index) && of[index] !== NO_VALUE && isThere(sides[index] - 1, split)) sidesOf[index] = of[index] === value ? 1 : 2; });
    const beside = further ? yield* compareSlices(table, sidesOf, measure, [], null, null, [], running) : null;
    const reasons = (beside?.times ?? []).map(({ from, to, perCase, notable }) => ({ from, to, notable, gap: perCase[0] - perCase[1] })).filter((time) => time.notable && time.gap * gap[0] > 0 && Math.abs(time.gap) >= WIDE * Math.abs(gap[0])).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 2).map(({ from, to, gap }) => ({ from, to, gap }));
    told.push({ column: label, value: values[value], logs, at: follow ? split + 1 : split, gap, reasons });
  }
  return told;
}

/** "Since q3.csv cases with Country “PL” take 4 days longer than the others, about as long before. They spend 3.9 days more between …" */
export function valueByLogSentence({ column, value, at, gap: [there, otherwise], reasons }: ValueByLog, logs: readonly string[], follow: boolean, steps: readonly string[], duration: (seconds: number) => string, mean: number): ComparisonText[] {
  const words = (gap: number, than: string) => Math.abs(gap) < WIDE / 2 * mean ? `about as long as${than}` : `${duration(Math.abs(gap))} ${gap > 0 ? "longer" : "less"} than${than}`;
  const [now, before] = [words(there, " the others"), words(otherwise, "").replace(/ (?:as|than)$/, "")];
  return [{ b: `${follow ? "Since" : "In"} ${logs[at]}` }, ` cases with ${column} `, { b: `“${value}”` }, ` take `, { b: now }, ` in the same log, ${before} ${follow ? "before" : logs.length === 2 ? `in ${logs[1 - at]}` : "in the other logs"}.`, ...texts(reasonsText(reasons, steps, duration))];
}

/** Round QY: a kind of cases told of, as the open log has them: which those are, to look at them by themselves. */
export interface KindToKeep { words: string; ids: () => string[]; }
/** Those of `found` that the log named `open` has where they take longer or shorter; none where that is an earlier log than the one it is so since. */
export function kindsToKeep({ found, logs, follow }: KindsByLog, open: string | undefined, table: Pick<FlatCases, "ids" | "columns">): KindToKeep[] {
  const own = open === undefined ? -1 : logs.indexOf(open);
  return own < 0 ? [] : found.flatMap(({ column, value, at }) => {
    if (follow ? own < at : own !== at) return [];
    const those = [...table.columns?.values() ?? []].find(({ label, values }) => label === column && values.includes(value));
    if (!those) return [];
    const number = those.values.indexOf(value);
    return [{ words: `cases with ${column} “${value}”`, ids: () => table.ids.filter((_, index) => those.of[index] === number) }];
  });
}

export const VALUES_BY_LOG = "Kinds of cases by log";
/** The same as a table: each value, and by how much its cases take longer than the others of each log. */
export const valueByLogTable = (found: readonly ValueByLog[], logs: readonly string[], unit: string): SheetTable => ({
  name: VALUES_BY_LOG, columns: [{ header: "Column" }, { header: "Value" }, { header: "Log" }, { header: "Cases", kind: "count" }, { header: `Average against the other cases of the log (${unit})`, kind: "hours" }],
  rows: found.flatMap(({ column, value, logs: own }) => own.map(({ cases, gap }, log) => [column, value, logs[log], cases, Number.isNaN(gap) ? null : hours(gap)])),
});
