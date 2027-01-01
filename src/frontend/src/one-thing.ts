// Round SE: steps that nearly the same cases go through are one thing that happens to them.
//
// Bags that miss their connection are “Left behind”, “Rebooked”, “Handed to courier” and “Delivered to address”. "In short" told of them at whichever step
// a finding was worked out at: that 22% of the short connections "end with “Delivered to address”" did not say what went wrong, and that “Prior
// authorization requested” is new stood above that one payer's claims are rejected since then, and that only those for brand drugs are: three lines, and one
// thing. What else the log had to say, a handler who damages eight times as many bags, was left to the report for it.
import type { ActivityStat, VariantStat } from "./types";

/** Of the cases with one of two such steps, the part that has both: some that came to the first still wait for the second as the log ends. */
const ALIKE = 0.9;
/** Of all cases, the part at most that goes through them: what most cases do is the process itself. */
const SOME = 0.5;
/** Pairs of steps counted at most: paths of hundreds of steps have too many, and then each step is a thing of its own. */
const MOST_PAIRS = 2_000_000;

export interface OneThing {
  /** Whether two steps are one thing. */
  same: (a: number, b: number) => boolean;
  /** The first step of the thing a step belongs to; the step itself where it stands alone. */
  first: (step: number) => number;
}

const known = new WeakMap<readonly unknown[], OneThing>();

/** Which steps of a log are one thing, by its paths. */
export function oneThing({ variants, activities }: { variants: readonly Pick<VariantStat, "activities" | "count">[]; activities: readonly Pick<ActivityStat, "name">[] }): OneThing {
  const before = known.get(variants);
  if (before) return before;
  const found = group(variants, activities.length);
  known.set(variants, found);
  return found;
}

function group(variants: readonly Pick<VariantStat, "activities" | "count">[], width: number): OneThing {
  const has = new Float64Array(width), of = Int32Array.from({ length: width }, (_, step) => step), paths = variants.map(({ activities }) => [...new Set(activities)]);
  let all = 0;
  paths.forEach((steps, at) => { all += variants[at].count; for (const step of steps) has[step] += variants[at].count; });
  const rare = paths.map((steps) => steps.filter((step) => has[step] <= SOME * all)), pairs = new Map<number, number>();
  if (rare.reduce((sum, { length }) => sum + length * length / 2, 0) > MOST_PAIRS) return { same: (a, b) => a === b, first: (step) => step };
  rare.forEach((steps, at) => steps.forEach((a, place) => { for (let next = place + 1; next < steps.length; next++) { const key = a * width + steps[next]; pairs.set(key, (pairs.get(key) ?? 0) + variants[at].count); } }));
  const order = (a: number, b: number) => pairs.get(a * width + b) ?? 0, root = (step: number): number => of[step] === step ? step : of[step] = root(of[step]);
  for (const key of pairs.keys()) {
    const a = Math.floor(key / width), b = key % width;
    // The one that mostly comes first stands for both.
    if (order(a, b) + order(b, a) < ALIKE * Math.max(has[a], has[b]) || order(a, b) < order(b, a)) continue;
    const [one, other] = [root(a), root(b)];
    if (one !== other) { const ahead = order(one, other) >= order(other, one); of[ahead ? other : one] = ahead ? one : other; }
  }
  return { same: (a, b) => root(a) === root(b), first: root };
}
