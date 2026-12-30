// Round QN: a simpler model of a log in which nearly every case takes a path of its own.
//
// The stays of a hospital are 1,434 different paths for 1,500 cases: tests and visits come at any time, again and again, between a few
// steps that every stay goes through. No path is common there, so there were no "Main paths", the model was 20 steps side by side that
// could each be left out, and Conformance had nothing usual to hold the cases against. The steps that most cases do, and do once, are
// what such a process is made of: between them alone the cases take a handful of paths.
import { modelPaths, type ModelPaths } from "./model-paths";
import { shareWords } from "./flow-layout";
import { numberFormat, type MineraExport, type VariantStat } from "./types";

type Log = Pick<MineraExport, "variants" | "trace_count" | "activities">;

/** The paths of a log between its main steps alone. */
export interface MainStepsPaths extends ModelPaths {
  /** The steps, the most frequent first. */ steps: string[];
  /** The steps left out, the most frequent first. */ without: string[];
  /** Every case's path between the main steps. */ between: VariantStat[];
}
export const MAIN_STEPS = "Main steps";
/** Which of the ways to say what a model holds is this one; the others are numbered by the cases of their rarest path, from 1 on. */
const OF_STEPS = 0;

/** Main paths of a log that hold less than this share of its cases are not what usually happens in it. */
const USUAL = 0.5;
/** The shares of the cases that do a step just once, from which on it is a main step: the first that leaves few enough paths. */
const ONCE = [0.5, 0.6, 0.7, 0.8];
/** Fewer steps say nothing of a process, more are no simpler model. */
const FEWEST = 3, MOST = 14;
/** The share of the cases that the common paths between the main steps must hold. */
const HELD = 0.6;

const casesOf = (variants: readonly VariantStat[]) => variants.reduce((sum, { count }) => sum + count, 0);

/** The paths between some steps: what is left of each case's path, how many cases have the same. */
function pathsBetween(variants: readonly VariantStat[], kept: readonly boolean[]): VariantStat[] {
  const found = new Map<string, VariantStat>();
  for (const { activities, count } of variants) {
    const own = activities.filter((id) => kept[id]), key = own.join(), same = found.get(key);
    if (same) same.count += count; else found.set(key, { activities: own, count });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

const known = new WeakMap<object, MainStepsPaths | null>();
/** The main steps of a log whose cases hardly share a path, and the common paths between them; null where its own paths are common, or no few steps are. */
export function mainSteps(data: Log): MainStepsPaths | null {
  const all = data.variants;
  if (!all?.length) return null;
  let own = known.get(all);
  if (own === undefined) known.set(all, own = found(data));
  return own;
}
function found({ variants, trace_count: cases, activities }: Log): MainStepsPaths | null {
  if (activities.length <= FEWEST || casesOf(variants) !== cases) return null;
  const usual = modelPaths({ variants, trace_count: cases }).find(({ least }) => least > 1);
  if (usual ? casesOf(usual.variants) >= USUAL * cases : variants.length < cases / 2) return null;
  const once = new Float64Array(activities.length), times = new Int32Array(activities.length);
  for (const { activities: path, count } of variants) {
    for (const id of path) times[id]++;
    for (const id of path) { if (times[id] === 1) once[id] += count; times[id] = 0; }
  }
  let before = 0;
  for (const share of ONCE) {
    const kept = Array.from(once, (count) => count >= share * cases), size = kept.filter(Boolean).length;
    if (size < FEWEST) return null;
    if (size > MOST || size === activities.length || size === before) continue;
    before = size;
    const between = pathsBetween(variants, kept);
    // Where all of them are few, or all alike, they are the common ones.
    const common = modelPaths({ variants: between, trace_count: cases }).find(({ least }) => least > 1)?.variants ?? between;
    if (common.some(({ count }) => count < 2) || casesOf(common) < HELD * cases) continue;
    const names = (wanted: boolean) => activities.map(({ name, count }, id) => ({ name, count, id })).filter(({ id }) => kept[id] === wanted).sort((a, b) => b.count - a.count).map(({ name }) => name);
    return { label: MAIN_STEPS, title: `Only the ${size} steps that most cases do, and do once`, least: OF_STEPS, variants: common, between, steps: names(true), without: names(false) };
  }
  return null;
}
export const ofMainSteps = (paths: ModelPaths): paths is MainStepsPaths => paths.least === OF_STEPS;

/** The ways to say what a model of this log is to hold: how many of its paths, or its main steps where hardly any path is common. */
export function offeredPaths(data: Log): ModelPaths[] {
  const paths = modelPaths(data), steps = mainSteps(data);
  if (!steps) return paths;
  return [...paths.length ? paths : [{ label: "Every path", title: "The model allows whatever any case did", least: 1, variants: data.variants }], steps];
}

/** What a model of the main steps is of, in words; `through`: the cases that run through it. */
export function mainStepsWords({ steps, without }: Pick<MainStepsPaths, "steps" | "without">, { cases, through }: { cases: number; through: number | null }): string {
  const others = without.length, names = without.slice(0, 2).map((name) => `“${name}”`);
  const left = others === 1 ? `The other one, ${names[0]}, comes at any time, again or seldom, and is left out.`
    : `The other ${numberFormat.format(others)}, ${others > 2 ? "such as " : ""}${names.join(others > 2 ? " or " : " and ")}, come at any time, again or seldom, and are left out.`;
  const held = through === null ? "" : through === cases ? ` Every case does these ${steps.length} as drawn.` : ` ${shareWords(through, cases)} of the cases do these ${steps.length} as drawn, the other ${numberFormat.format(cases - through)} do not.`;
  return `Of the ${numberFormat.format(steps.length + others)} steps these are the ${steps.length} that most cases do, and do once. ${left}${held}`;
}
