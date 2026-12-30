// Round LM-C301: a column that only says again which steps a case went through: yes or no to whether something was done, or the stage it has come to.
//
// HubSpot's "Is Closed Won" is true of the deals that came to "Closed won", and a shop's "Returned" is "Yes" of the orders that came
// back. As a kind of case it was the first line of a sales pipeline: "Since Nov 2025 cases with Is Closed Won “false” make up 89% of
// all, 56% before", of deals that had only not been won yet; and "cases with Returned “Yes” take longer" beside the step that says it.
import { stepsIn } from "./lean-cases";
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
