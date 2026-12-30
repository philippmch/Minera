// Round QK: which cases take far longer (or shorter) between two steps than the others, and between which steps it happens.
//
// Behavior opened on a table of averages between all pairs of steps, and listed far below it the pairs with cases off the average.
// A month lost between "Packed" and "Shipped" was told there for every pair it lies between: of six steps in a row, fifteen lines
// said the same. Here each unusual time that is mostly another one of the same case is left to that one, and the cases are at
// hand: to be opened, kept, and held against the others.
import { MET, MISSED, OPEN, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { StepTimes } from "./temporal-overview";

/** A time between two steps of a case that is far from the average. */
export interface UnusualTime { caseId: string; from: string; to: string; seconds: number; average: number; /** Standard deviations from the average. */ away: number; }

/** Two steps with the cases that are far off between them, those furthest off first. */
export interface UnusualStep { from: string; to: string; average: number; longer: number; shorter: number; times: UnusualTime[]; }

/** More unusual times than this are told by the pairs of steps alone, as the short answer has them. */
export const MOST_TIMES = 400_000;
/** How many rows the server's list has for this answer. */
export const unusualRows = ({ pairs }: Pick<StepTimes, "pairs">): number => pairs.reduce((sum, { unusual }) => sum + (unusual ? unusual.longer + unusual.shorter : 0), 0);

/** The rows of the server's list (case, from, to, seconds, average, deviation, how many deviations away), without its header. */
export function* unusualTimeSlices(csv: string): Slices<UnusualTime[]> {
  const found: UnusualTime[] = [], size = csv.length;
  let at = csv.indexOf("\n") + 1, fields: string[] = [];
  while (at > 0 && at < size) {
    let value: string;
    if (csv[at] === '"') {
      let end = at + 1;
      while ((end = csv.indexOf('"', end)) >= 0 && csv[end + 1] === '"') end += 2;
      if (end < 0) break;
      value = csv.slice(at + 1, end).replaceAll('""', '"'); at = end + 1;
    } else {
      let end = at;
      while (end < size && csv[end] !== "," && csv[end] !== "\n") end++;
      value = csv.slice(at, end); at = end;
    }
    fields.push(value);
    const ends = at >= size || csv[at] === "\n";
    at++;
    if (!ends) continue;
    const [caseId, from, to, seconds, average, , away] = fields;
    if (fields.length >= 7) found.push({ caseId, from, to, seconds: Number(seconds), average: Number(average), away: Number(away) });
    fields = [];
    if (found.length % 20_000 === 0) yield;
  }
  return found;
}

/** Of what a time is over (or under) the average, the part another one must hold to stand for it. */
const MOSTLY = 0.5;

/** Whether `one` is off because `other` is: a shorter time that shares its first or its last step, and most of what is too much or too little. */
const heldBy = (one: UnusualTime, other: UnusualTime): boolean => {
  const off = one.seconds - one.average, own = other.seconds - other.average;
  return (one.from === other.from || one.to === other.to) && Math.sign(off) === Math.sign(own) && Math.abs(own) >= MOSTLY * Math.abs(off)
    // As long as the other where both steps were done at one time: then the pair that is usually closer.
    && (other.seconds < one.seconds || other.seconds === one.seconds && (other.average < one.average || other.average === one.average && (other.from < one.from || other.from === one.from && other.to < one.to)));
};

/** Where the cases are off: each unusual time that is not another one's, by the two steps it lies between. */
export function* unusualStepSlices(times: readonly UnusualTime[]): Slices<UnusualStep[]> {
  const cases = new Map<string, UnusualTime[]>();
  yield* inChunks(times.length, (start, end) => {
    for (let at = start; at < end; at++) { const own = cases.get(times[at].caseId); if (own) own.push(times[at]); else cases.set(times[at].caseId, [times[at]]); }
  });
  const steps = new Map<string, UnusualStep>(), all = [...cases.values()];
  yield* inChunks(all.length, (start, end) => {
    for (let place = start; place < end; place++) for (const one of all[place]) {
      if (all[place].some((other) => other !== one && heldBy(one, other))) continue;
      const key = one.from + "\u0000" + one.to;
      let step = steps.get(key);
      if (!step) steps.set(key, step = { from: one.from, to: one.to, average: one.average, longer: 0, shorter: 0, times: [] });
      if (one.seconds > one.average) step.longer++; else step.shorter++;
      step.times.push(one);
    }
  });
  for (const step of steps.values()) { step.times.sort((x, y) => y.away - x.away || (x.caseId < y.caseId ? -1 : 1)); yield; }
  return [...steps.values()].sort((x, y) => y.times.length - x.times.length || y.times[0].away - x.times[0].away);
}

/** Every case with an unusual time. */
export const unusualCases = (steps: readonly UnusualStep[]): Set<string> => new Set(steps.flatMap(({ times }) => times.map(({ caseId }) => caseId)));

/** "cases that take far longer from “A” to “B”", as a filter and the comparison name them. */
export function unusualWords(step: Pick<UnusualStep, "from" | "to" | "longer" | "shorter"> | null): string {
  if (!step) return "cases with an unusual time between two steps";
  return `cases that take far ${step.longer ? step.shorter ? "longer or shorter" : "longer" : "shorter"} from “${step.from}” to “${step.to}”`;
}

/** These cases as the ones that break a rule, for whose they are most often and since when (broken-rules.ts). */
export function unusualAsRule(ids: ReadonlySet<string>, traces: readonly { case_id: string }[]): RuleResult {
  const met = Int8Array.from(traces, ({ case_id }) => ids.has(case_id) ? MISSED : MET), broken: number[] = [];
  met.forEach((how, index) => { if (how === MISSED) broken.push(index); });
  return { rule: { kind: "has", a: "", b: "" }, met, kept: { met: met.length - broken.length, missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 };
}

/** The same, for when there are more or fewer of them: a case still running that is not off so far may yet be. */
export const unusualSoFar = (rule: RuleResult, running: Uint8Array): Pick<RuleResult, "met"> => ({ met: rule.met.map((how, index) => how === MET && running[index] === RUNNING ? OPEN : how) });

/** The steps between which cases are off, and each of those cases, for a workbook. */
export function unusualTables(steps: readonly UnusualStep[]): SheetTable[] {
  const rows = steps.flatMap(({ from, to, average, times }) => times.map(({ caseId, seconds, away }) => [caseId, from, to, seconds / 3600, average / 3600, away]));
  return [
    { name: "Unusual times", columns: [{ header: "From" }, { header: "To" }, { header: "Cases far longer", kind: "count" }, { header: "Cases far shorter", kind: "count" }, { header: "Average (hours)", kind: "hours" }, { header: "Furthest off (hours)", kind: "hours" }, { header: "Case furthest off" }],
      rows: steps.map(({ from, to, average, longer, shorter, times: [first] }) => [from, to, longer, shorter, average / 3600, first.seconds / 3600, first.caseId]) },
    { name: "Cases with unusual times", columns: [{ header: "Case" }, { header: "From" }, { header: "To" }, { header: "Time (hours)", kind: "hours" }, { header: "Average (hours)", kind: "hours" }, { header: "Standard deviations away", kind: "number" }], rows, size: rows.length },
  ];
}
