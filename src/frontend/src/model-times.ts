// Round RJ: how long cases wait before each step of a drawn process.
//
// "Where does the time go" was told by the steps of the log, one after the other (Timing, the process map). Whoever has a drawing
// asks it of the drawing. Waited is from the step the drawing has before it: a parallel branch, or a step the drawing does not
// know, does not cut the wait short.
import { isStep } from "./bpmn-file";
import type { StepFigure } from "./bpmn-picture";
import type { FlatCases } from "./flat-cases";
import { modelFlow } from "./model-flow";
import type { OwnModel } from "./own-model";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { middleOf, type Measure } from "./timing-overview";

export interface StepTime { /** Times it was waited for, the typical wait and all of them together (seconds). */ waits: number; wait: number; sum: number; /** How long the step itself typically takes, where the log has its start. */ took: number | null; }
/** By the step's id in the drawing; `total`: all waits before all steps. */
export interface ModelTimes { of: ReadonlyMap<string, StepTime>; total: number; }

const middle = (values: number[]) => middleOf(Float64Array.from(values).sort());

export function* modelTimesSlices(own: OwnModel, { names, offsets, steps, ends, starts }: Pick<FlatCases, "names" | "offsets" | "steps" | "ends" | "starts">, measure: Measure): Slices<ModelTimes> {
  const of = new Map<string, StepTime>();
  if (!own.bpmn) return { of, total: 0 };
  const flow = modelFlow(own.bpmn, own.process, own.match, names), place = new Map(names.map((name, step) => [name, step]));
  interface Drawn { id: string; before: number[]; waits: number[]; }
  const drawn: Drawn[] = [], byStep: Drawn[][] = names.map(() => []), took: (number[] | null)[] = names.map(() => null);
  for (const node of own.bpmn.nodes) {
    const before = node.process === own.process && isStep(node, own.bpmn) ? flow.before(node.id) : null;
    if (!before) continue;
    const one: Drawn = { id: node.id, before: [...before.steps].map((name) => place.get(name)!), waits: [] };
    drawn.push(one);
    for (const name of own.match.get(node.name)!) { const step = place.get(name); if (step !== undefined) { byStep[step].push(one); took[step] ??= []; } }
  }
  // Where a step was last done in the case that is read.
  const last = new Int32Array(names.length), size = offsets.length - 1;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const first = offsets[index];
      for (let at = first; at < offsets[index + 1]; at++) {
        const step = steps[at], begun = starts && starts[at] <= ends[at] ? starts[at] : ends[at], own_ = last[step] > first ? last[step] : 0;
        let best: Drawn | null = null, since = 0;
        // `last` holds places counted from 1; one in this case is after its first. The latest of the steps before it, and only the first time after that one.
        for (const one of byStep[step]) for (const other of one.before) if (last[other] > first && last[other] > since && (last[other] > own_ || other === step)) { best = one; since = last[other]; }
        if (best && !Number.isNaN(begun) && !Number.isNaN(ends[since - 1])) best.waits.push(begun > ends[since - 1] ? measure(ends[since - 1], begun) : 0);
        if (starts && starts[at] <= ends[at]) took[step]?.push(measure(starts[at], ends[at]));
        last[step] = at + 1;
      }
    }
  });
  let total = 0;
  for (const { id, waits } of drawn) {
    yield;
    const own_ = own.match.get(own.bpmn.nodes.find((node) => node.id === id)!.name)!.flatMap((name) => took[place.get(name) ?? -1] ?? []), sum = waits.reduce((all, one) => all + one, 0);
    if (!waits.length && !own_.length) continue;
    of.set(id, { waits: waits.length, wait: waits.length ? middle(waits) : NaN, sum, took: own_.length ? middle(own_) : null });
    total += sum;
  }
  return { of, total };
}

/** The times on the drawing: above each step how long it is waited for, below it how long it takes; tinted by its part of all waiting. */
export function timeFigures(own: OwnModel, { of, total }: ModelTimes, short: (seconds: number) => string, long: (seconds: number) => string): Map<string, StepFigure> {
  const figures = new Map<string, StepFigure>();
  for (const node of own.bpmn?.nodes ?? []) {
    if (node.process !== own.process || !isStep(node, own.bpmn!)) continue;
    const time = of.get(node.id), waited = time && time.waits > 0;
    if (!time) { const absent = !own.match.get(node.name)?.length; figures.set(node.id, { figure: null, wrong: null, tint: 0, absent, title: absent ? `${node.name}\nNot in the log.` : node.name }); continue; }
    const part = waited && total > 0 ? time.sum / total : 0;
    figures.set(node.id, {
      figure: time.took === null ? null : short(time.took), wait: waited ? short(time.wait) : null, wrong: null, absent: false, tint: part >= 0.05 ? Math.min(1, 1.5 * part) : 0,
      title: [node.name, ...(waited ? [`Cases typically wait ${long(time.wait)} before it`, ...(total > 0 ? [`${shareText(time.sum, total)} of all waiting between the model's steps`] : [])] : []), ...(time.took === null ? [] : [`It typically takes ${long(time.took)}`])].join("\n"),
    });
  }
  return figures;
}

/** The waits for a workbook; none where no step was waited for. */
export function timeTable(own: OwnModel, { of, total }: ModelTimes): SheetTable[] {
  const rows = (own.bpmn?.nodes ?? []).flatMap(({ id, name }) => { const time = of.get(id); return time ? [[name, (own.match.get(name) ?? []).join(", "), time.waits, time.waits ? time.wait / 3600 : null, total > 0 ? time.sum / total : null, time.took === null ? null : time.took / 3600]] : []; });
  return rows.length ? [{ name: "Waits in the model", columns: [{ header: "Step" }, { header: "In the log" }, { header: "Times waited for", kind: "count" }, { header: "Typical wait before it (hours)", kind: "hours" }, { header: "Share of all waiting", kind: "percent" }, { header: "Typically takes (hours)", kind: "hours" }], rows }] : [];
}

/** "Cases wait longest before “Pay out loan”: typically 12 days, 45% of all waiting between the model's steps." */
export function timeWords(own: OwnModel, { of, total }: ModelTimes, long: (seconds: number) => string): string | null {
  if (!(total > 0)) return null;
  const steps = (own.bpmn?.nodes ?? []).flatMap(({ id, name }) => { const time = of.get(id); return time && time.waits > 0 ? [{ name, ...time }] : []; }).sort((a, b) => b.sum - a.sum), [first, second] = steps;
  if (!second || first.sum < 1.2 * total / steps.length) return null;
  const next = second.sum >= 0.15 * total ? `; before “${second.name}” ${long(second.wait)} (${shareText(second.sum, total)})` : "";
  return `Most waiting is before “${first.name}”: cases typically wait ${long(first.wait)} for it, ${shareText(first.sum, total)} of all waiting between the model's steps${next}.`;
}
