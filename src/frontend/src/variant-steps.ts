import type { MineraExport } from "./types";

/** Every variant's steps in one array: variant `v` holds `steps[from[v]]` up to `steps[from[v + 1]]`, in `count[v]` cases. */
export interface VariantSteps { steps: Int32Array; from: Int32Array; count: Float64Array; /** One more than the highest activity. */ size: number;
  /** The cases that have each activity. */ cases: Float64Array }

const kept = new WeakMap<MineraExport["variants"], VariantSteps>();

/**
 * Round LM-C258: the cases' ways through the map. Where steps have starts, the paths go by when each step started and the variants by
 * when it ended: the map without its rare steps was drawn from the variants, and most of its paths changed.
 */
export const mapVariants = (data: Pick<MineraExport, "variants" | "path_variants">): MineraExport["variants"] => data.path_variants ?? data.variants;

/**
 * Round MZ: the variants for a pass that is made over and over (the report's map is laid out with one activity fewer
 * until it fits its page): on a log with a hundred thousand variants a pass over their own lists stopped the page.
 */
export function variantSteps(variants: MineraExport["variants"]): VariantSteps {
  const before = kept.get(variants);
  if (before) return before;
  const from = new Int32Array(variants.length + 1), count = new Float64Array(variants.length);
  variants.forEach((variant, at) => { from[at + 1] = from[at] + variant.activities.length; count[at] = variant.count; });
  const steps = new Int32Array(from[variants.length]);
  let size = 0;
  variants.forEach(({ activities }, at) => {
    let to = from[at];
    for (const id of activities) { steps[to++] = id; if (id >= size) size = id + 1; }
  });
  const cases = new Float64Array(size), met = new Int32Array(size).fill(-1);
  for (let at = 0; at < count.length; at += 1) for (let step = from[at]; step < from[at + 1]; step += 1) {
    const id = steps[step];
    if (met[id] !== at) { met[id] = at; cases[id] += count[at]; }
  }
  const found = { steps, from, count, size, cases };
  kept.set(variants, found);
  return found;
}

/**
 * Round LM-C259: the steps of a variant in the order the map's paths take them: picked beside the map of a log with starts, it lit up
 * paths its cases do not take. Of the ways with the same steps the one that goes on from step to step most as the variant does, and
 * of those the most cases'.
 */
export function wayOfVariant(data: Pick<MineraExport, "variants" | "path_variants">, variant: number): readonly number[] {
  const steps = data.variants[variant].activities, ways = data.path_variants;
  if (!ways) return steps;
  const sorted = (list: readonly number[]) => [...list].sort((a, b) => a - b).join(" "), own = sorted(steps), pairs = new Map<string, number>();
  for (let at = 1; at < steps.length; at += 1) { const pair = `${steps[at - 1]}>${steps[at]}`; pairs.set(pair, (pairs.get(pair) ?? 0) + 1); }
  let best: { way: readonly number[]; alike: number; count: number } | null = null;
  for (const { activities: way, count } of ways) {
    if (way.length !== steps.length || sorted(way) !== own) continue;
    const left = new Map(pairs);
    let alike = 0;
    for (let at = 1; at < way.length; at += 1) { const pair = `${way[at - 1]}>${way[at]}`, more = left.get(pair) ?? 0; if (more) { alike += 1; left.set(pair, more - 1); } }
    if (!best || alike > best.alike || alike === best.alike && count > best.count) best = { way, alike, count };
  }
  return best?.way ?? steps;
}
