// Round LM-C306: a value that is a step by another name.
//
// A clinical study's records put those who are not let in under "ARM": "Screen Failure", and note the step "SCREEN FAILURE". "Cases with ARM
// “Screen Failure” take less time: typically 10 days, the others 123 days" was one of the first lines, of an arm nobody was ever treated in:
// it is how these cases end, which the report says of the step itself.
import { stepsIn } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** The part of a value's cases that must have the step it is named like, and that of the step's cases that must have the value. */
const SAME = 0.95;
const plain = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** What is ticked off or not. */
const YES_OR_NO = /^(?:y|n|yes|no|true|false|t|f|1|0|x|j|ja|nein|oui|non|o|s|si|sí|sì|sim|não|nee|tak|nie|nej)$/iu;
/**
 * Round LM-C307: a yes or no that only says whether a case went through a step: an ambulance's "HELD INDICATOR" is "Y" for those taken to hospital,
 * and "Cases with HELD INDICATOR “N” take less time" is that the way there was left out.
 */
function* saysWhetherStep(traces: readonly Trace[], values: readonly { value: string }[], steps: number, valueOf: (index: number) => string | null | undefined): Slices<boolean> {
  if (values.length !== 2 || !values.every(({ value }) => YES_OR_NO.test(value.trim()))) return false;
  const went = values.map(() => new Float64Array(steps)), cases = [0, 0];
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const said = valueOf(index), side = values.findIndex(({ value }) => value === said);
    if (side < 0) continue;
    cases[side]++;
    for (const step of new Set(Array.from(stepsIn(traces[index])))) went[side][step]++;
  } });
  return cases[0] > 0 && cases[1] > 0 && [0, 1].some((side) => went[side].some((held, step) => held >= SAME * cases[side] && went[1 - side][step] <= (1 - SAME) * cases[1 - side]));
}

/** Of a column's values those named like a step that their cases, and hardly any other, go through. `valueOf`: a case's value. */
export function* stepValues(traces: readonly Trace[], values: readonly { value: string; cases: number }[], activities: readonly string[], valueOf: (index: number) => string | null | undefined): Slices<ReadonlySet<string>> {
  if (yield* saysWhetherStep(traces, values, activities.length, valueOf)) return new Set(values.map(({ value }) => value));
  const steps = new Map<string, number>(activities.map((name, step) => [plain(name), step])), asked = new Map<string, { step: number; cases: number; both: number }>(), went = new Map<number, number>();
  for (const { value } of values) { const step = steps.get(plain(value)); if (step !== undefined && plain(value)) { asked.set(value, { step, cases: 0, both: 0 }); went.set(step, 0); } }
  if (!asked.size) return new Set();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const own = stepsIn(traces[index]), value = valueOf(index), said = value ? asked.get(value) : undefined;
    for (const step of went.keys()) if (Array.prototype.includes.call(own, step)) { went.set(step, went.get(step)! + 1); if (said?.step === step) said.both++; }
    if (said) said.cases++;
  } });
  const same = new Set([...asked].filter(([, { step, cases, both }]) => cases > 0 && both >= SAME * cases && both >= SAME * went.get(step)!).map(([value]) => value));
  // What most cases have is no exception beside kinds of cases: of patients discharged, admitted or gone before they were seen each way takes its time.
  return values.reduce((sum, { value, cases }) => sum + (same.has(value) ? cases : 0), 0) < traces.length / 2 ? same : new Set();
}
