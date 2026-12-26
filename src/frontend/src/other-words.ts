// Round LM-C222: one process whose steps are called otherwise in some of its cases. A company's system writes a status in the
// language of whoever is signed in: Zürich's tickets go from "Eröffnet" to "Geschlossen", Lausanne's from "Ouvert" to
// "Clôturé". No case mixes the two, so the log read as three processes of five steps each, and nothing could be held
// against each other but the whole duration. Where each group of cases goes the same way under names of its own, the
// steps at the same place are offered to be read as one.
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";

export interface OtherWords {
  /** The column that tells the groups apart ("Sheet") and each group's values in it; without one the groups have no names. */
  column?: string;
  groups: { values: readonly string[]; cases: number }[];
  /** The steps that seem to be one, a name for each group in their order, as places in the table's names. */
  steps: (readonly number[])[];
}

/** Groups looked for, cases and steps of each at least, and the share of the log they must hold together. */
const GROUPS = 6, CASES = 20, STEPS = 4, HELD = 0.98;
/** The share of a group's cases on its most common path, and by how much the shares of cases that do a step may differ. */
const COMMON = 0.25, APART = 0.15;

const found = sharedSlices<OtherWords | null>();
export const otherWordsSlices = (table: FlatCases): Slices<OtherWords | null> => found(table, [], () => findOtherWords(table));

function* findOtherWords({ names, offsets, steps, ids, columns }: FlatCases): Slices<OtherWords | null> {
  const count = names.length, size = ids.length;
  if (count < 2 * STEPS || size < 2 * CASES) return null;
  // Steps of one case belong together.
  const above = Int32Array.from({ length: count }, (_, step) => step), rootOf = (step: number) => { while (above[step] !== step) step = above[step] = above[above[step]]; return step; };
  let left = count;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to && left > 1; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
    const one = rootOf(steps[at - 1]), other = rootOf(steps[at]);
    if (one !== other) { above[one] = other; left--; }
  } });
  if (left < 2) return null;
  const own = new Map<number, { cases: number; paths: Map<string, number>; does: Map<number, number> }>();
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (offsets[index] === offsets[index + 1]) continue;
    const root = rootOf(steps[offsets[index]]), path = steps.subarray(offsets[index], offsets[index + 1]), key = path.join(",");
    const group = own.get(root) ?? { cases: 0, paths: new Map<string, number>(), does: new Map<number, number>() };
    group.cases++; group.paths.set(key, (group.paths.get(key) ?? 0) + 1);
    for (const step of new Set(path)) group.does.set(step, (group.does.get(step) ?? 0) + 1);
    own.set(root, group);
  } });
  const large = [...own].filter(([, { cases }]) => cases >= CASES).sort(([, a], [, b]) => b.cases - a.cases);
  if (large.length < 2 || large.length > GROUPS || large.reduce((sum, [, { cases }]) => sum + cases, 0) < HELD * size) return null;
  const read = large.map(([, { cases, paths, does }]) => {
    const [key, times] = [...paths].reduce((best, path) => path[1] > best[1] ? path : best), path = key.split(",").map(Number), share = (step: number) => does.get(step)! / cases;
    // Beside the usual way, the steps only some cases go through: the one most of them do is the same one in each group.
    return { cases, times, path, share, beside: [...does.keys()].filter((step) => !path.includes(step)).sort((a, b) => share(b) - share(a)) };
  });
  const [first] = read, together = first.path.length;
  if (together < STEPS || read.some(({ path, times, cases }) => path.length !== together || new Set(path).size !== together || times < COMMON * cases)) return null;
  const alike = (steps: readonly number[]) => { const shares = steps.map((step, at) => read[at].share(step)); return Math.max(...shares) - Math.min(...shares) <= APART; };
  const same = first.path.map((_, place) => read.map(({ path }) => path[place]));
  if (!same.every(alike)) return null;
  // One step beside the usual way in each group is told by itself; of several it would be a guess which is which.
  if (read.every(({ beside }) => beside.length === 1) && alike(read.map(({ beside }) => beside[0]))) same.push(read.map(({ beside }) => beside[0]));
  const place = new Map(large.map(([root], at) => [root, at])), groupOf = (index: number) => offsets[index] === offsets[index + 1] ? -1 : place.get(rootOf(steps[offsets[index]])) ?? -1;
  let named: { column: string; size: number; values: string[][] } | null = null;
  // Of a site and its people, the site.
  for (const { label, values, of } of columns?.values() ?? []) {
    if (named && values.length >= named.size) continue;
    const whose = new Int32Array(values.length).fill(-1);
    let fits = true;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to && fits; index++) { const value = of[index], group = groupOf(index); if (group < 0) continue; if (value >= values.length || whose[value] >= 0 && whose[value] !== group) fits = false; else whose[value] = group; } });
    if (fits) named = { column: label, size: values.length, values: read.map((_, group) => values.filter((_, value) => whose[value] === group)) };
  }
  return { ...(named ? { column: named.column } : {}), groups: read.map(({ cases }, at) => ({ cases, values: named?.values[at] ?? [] })), steps: same };
}
