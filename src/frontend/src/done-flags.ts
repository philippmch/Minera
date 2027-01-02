// Round LM-C301: a column that only says again which steps a case went through: yes or no to whether something was done, or the stage it has come to.
//
// HubSpot's "Is Closed Won" is true of the deals that came to "Closed won", and a shop's "Returned" is "Yes" of the orders that came
// back. As a kind of case it was the first line of a sales pipeline: "Since Nov 2025 cases with Is Closed Won “false” make up 89% of
// all, 56% before", of deals that had only not been won yet; and "cases with Returned “Yes” take longer" beside the step that says it.
//
// Round TD: nor does the count of how often something was done. A ticket tool's "reopen_count" is 1 of the tickets that were opened again: held against others with
// the same count, one engineer's tickets came back no more often than anybody's, and that a third of them did, 9% of the others', was told nowhere.
import { cellIn, stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export const IS_SO = /^\s*(?:yes|true|y|t|x|1(?:\.0+)?|ja|j|oui|s[iíì]|sim|tak|ano)\s*$/iu, IS_NOT_SO = /^\s*(?:no|false|n|f|0(?:\.0+)?|nein|nee|non|n[ãa]o|nie|ne)\s*$/iu;
/** What was done by the end, by the column's name. "Guarantor needed", "Photo required" and "Reply requested" are known before, and may be why. */
const DONE = /(?:^|\s)(?:\p{L}{2,}ed|won|lost|sent|paid|done|sold|met|made|kept|written off|over|ge\p{L}{2,}(?:t|en)|\p{L}{3,}iert|bezahlt|erledigt|bestanden|verloren|(?:zu)?rück\p{L}+)\??$/iu, BEFORE = /(?:^|\s)(?:needed|required|requested|expected|wanted|desired|preferred|planned|scheduled|allowed|permitted|insured|related|married|retired|furnished|based|(?:un)?limited|used|refurbished|imported|gewünscht|geplant|gebraucht|benötigt|erforderlich)\??$/iu;
const plain = (label: string): string => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/[_\s]+/gu, " ").replace(/\s+(?:flag|ind(?:icator)?|yn|y\/n)$/iu, "").trim();
export const saysDone = (label: string): boolean => DONE.test(plain(label)) && !BEFORE.test(plain(label));

/** The part of a step's cases that must have a yes, that of the cases with one that must go through such a step, and that of all cases that may have one. */
const SURE = 0.98, COVERED = 0.95, MOST = 0.9;
/** Cases a step needs to be one of them. */
const FEWEST = 10;

/** "Deal Stage", "Current step", "Phase": how far a case has come. A status is how it ended as often ("Did not attend"), which said-outcomes.ts tells. */
const STAGE = /(?:^|\s)(?:stage|phase|step|milestone|stadium|fase|étape|etapa|stufe)(?:\s+(?:name|label|now))?$/iu;
/** Different values a stage may have. */
const STAGES = 20;

/** "reopen_count", "Anzahl Weiterleitungen", "Number of reassignments", "# of retries". */
const COUNTED = /(?:^|[^\p{L}])(?:count|cnt|counter|number of|no\.? of|nr\.? of|num|times|anzahl|anz|zähler|nombre|nb|número|numero|cantidad|quantidade|aantal|antal|liczba|počet)(?:[^\p{L}]|$)|#|(?:reopens|reopenings|reassignments|retries|attempts|repeats|escalations|returns)$/iu;
/** Cases looked at, those of them that must have another number than none, and rows of them that must have the very number of times. */
const SAMPLED = 3_000, COUNTED_CASES = 10, THE_SAME = 0.97, MOST_TIMES = 1_000;
const counting = new WeakMap<readonly Trace[], Map<string, boolean>>();
/** Round TD: whether a column counts how often its cases have done one of the steps: so far, in each row, or in all. */
export function countsSteps(traces: readonly Trace[], level: "case" | "event", key: string): boolean {
  if (!COUNTED.test(plain(key)) && !COUNTED.test(key)) return false;
  let known = counting.get(traces);
  if (!known) counting.set(traces, known = new Map());
  const id = `${level}:${key}`;
  let found = known.get(id);
  if (found === undefined) known.set(id, found = countsOne(traces, level, key));
  return found;
}

function countsOne(traces: readonly Trace[], level: "case" | "event", key: string): boolean {
  // By step: the rows (or cases) in which either the column or the step says there was one, and those in which both say as many; so far, and by the end.
  const either = [[], []] as number[][], same = [[], []] as number[][], cases: number[] = [], every = Math.max(1, Math.ceil(traces.length / SAMPLED));
  let some = 0, none = 0;
  for (let index = 0; index < traces.length; index += every) {
    const steps = stepsIn(traces[index]), rows: { at: number; number: number }[] = [];
    const add = (text: string | null | undefined, at: number) => { if (!text?.trim()) return true; const number = Number(text); if (!Number.isInteger(number) || number < 0 || number > MOST_TIMES) return false; rows.push({ at, number }); return true; };
    if (level === "case" ? !add(traces[index].attributes?.[key], steps.length - 1) : Array.from({ length: steps.length }, (_, at) => add(cellIn(traces[index], at, key), at)).includes(false)) return false;
    if (!rows.length) continue;
    const all = new Map<number, number>(), sofar = new Map<number, number>();
    for (let at = 0; at < steps.length; at++) all.set(steps[at], (all.get(steps[at]) ?? 0) + 1);
    if (rows.some(({ number }) => number > 0)) some++; else none++;
    for (const step of all.keys()) cases[step] = (cases[step] ?? 0) + 1;
    let next = 0;
    for (const { at, number } of rows) {
      while (next <= at) { sofar.set(steps[next], (sofar.get(steps[next]) ?? 0) + 1); next++; }
      for (const step of all.keys()) [sofar, all].forEach((times, way) => { const done = times.get(step) ?? 0; if (!done && !number) return; either[way][step] = (either[way][step] ?? 0) + 1; if (done === number) same[way][step] = (same[way][step] ?? 0) + 1; });
    }
  }
  // Nearly all that were opened again have a count, and the cases with one are as many. Which attempt it is, 1 to 4, is no such count: all begin with the first.
  return some >= COUNTED_CASES && none >= COUNTED_CASES && cases.some((held, step) => held >= THE_SAME * some && held * THE_SAME <= some && [0, 1].some((way) => (same[way][step] ?? 0) >= THE_SAME * (either[way][step] ?? Infinity)));
}

/** Whether a column says no more than which steps its cases went through. `valueOf`: a case's value; `distinct`: how many different ones there are. */
export function* repeatsStepsSlices(traces: readonly Trace[], label: string, distinct: number, valueOf: (index: number) => string | null | undefined): Slices<boolean> {
  if (distinct < 1 || distinct > STAGES) return false;
  return distinct <= 2 && saysDone(label) && (yield* doneSlices(traces, valueOf)) || distinct > 1 && STAGE.test(plain(label)) && (yield* stageSlices(traces, distinct, valueOf));
}

/** Whether each value stands for one step that its cases have come to last, and each such step for one value. */
function* stageSlices(traces: readonly Trace[], distinct: number, valueOf: (index: number) => string | null | undefined): Slices<boolean> {
  const lasts = new Map<string, number[]>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const value = valueOf(index), steps = stepsIn(traces[index]);
    if (!value || !steps.length) continue;
    let counts = lasts.get(value);
    if (!counts) lasts.set(value, counts = []);
    const last = steps[steps.length - 1];
    counts[last] = (counts[last] ?? 0) + 1;
  } });
  const usual = new Set<number>();
  let cases = 0, there = 0;
  for (const counts of lasts.values()) {
    let most = -1;
    counts.forEach((count, step) => { cases += count; if (most < 0 || count > counts[most]) most = step; });
    usual.add(most); there += counts[most];
  }
  return cases >= FEWEST && usual.size === distinct && there >= SURE * cases;
}

/** Whether the cases with a yes are those that went through certain steps, and no others. */
function* doneSlices(traces: readonly Trace[], valueOf: (index: number) => string | null | undefined): Slices<boolean> {
  const size = traces.length, yes = new Uint8Array(size), all: number[] = [], held: number[] = [], seen: number[] = [];
  let count = 0, known = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const value = valueOf(index), steps = stepsIn(traces[index]);
    if (value && IS_SO.test(value)) { yes[index] = 1; count++; known++; } else if (value) { if (!IS_NOT_SO.test(value)) { count = NaN; return; } known++; }
    for (let at = 0; at < steps.length; at++) { const step = steps[at]; if (seen[step] === index) continue; seen[step] = index; all[step] = (all[step] ?? 0) + 1; held[step] = (held[step] ?? 0) + yes[index]; }
  } });
  if (!(count >= FEWEST) || !known || count > MOST * size) return false;
  const says = all.map((cases, step) => cases >= FEWEST && held[step] >= SURE * cases);
  if (!says.some(Boolean)) return false;
  let covered = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (yes[index]) { const steps = stepsIn(traces[index]); for (let at = 0; at < steps.length; at++) if (says[steps[at]]) { covered++; break; } } });
  return covered >= COVERED * count;
}
