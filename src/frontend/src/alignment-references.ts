// An alignment answer whose moves are named by position (round MJ).
//
// The app asks /api/align for by_reference=true. The backend then writes each
// distinct move and step once, under "move_list" and "step_list"; a variant
// holds "moves": [0, 3, ...] and "path": [0, 1, ...] in place of its
// activities, and "optimal_alignments" only where there are others than its
// own moves. BPIC 2012's 4,366 paths took 125 MB written out, 4.7 MB named.
// expandAlignmentReferences puts the moves back (shared, not copied) right
// after the answer is read, so every view reads the usual shape.

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Expands `value` in place; an answer without references is left as it is. */
export function expandAlignmentReferences(value: unknown): void {
  if (!record(value) || !Array.isArray(value.move_list) || !Array.isArray(value.step_list)) return;
  const named = (list: unknown[], indices: unknown): unknown[] => {
    if (!Array.isArray(indices)) throw new Error("the Minera backend returned an invalid alignment");
    return indices.map((index) => {
      if (typeof index !== "number" || !(index in list)) throw new Error("the Minera backend returned an invalid alignment");
      return list[index];
    });
  };
  const moves = value.move_list, steps = value.step_list;
  const path = (item: Record<string, unknown>) => {
    const walked = named(steps, item.path) as Array<{activity: number | null; activity_name: string}>;
    delete item.path;
    return walked;
  };
  for (const variant of Array.isArray(value.variants) ? value.variants : []) {
    if (!record(variant)) continue;
    const walked = path(variant);
    variant.activities = walked.map((step) => step.activity);
    variant.activity_names = walked.map((step) => step.activity_name);
    variant.moves = named(moves, variant.moves);
    variant.optimal_alignments = Array.isArray(variant.optimal_alignments)
      ? variant.optimal_alignments.map((alternative) => named(moves, alternative)) : [variant.moves];
  }
  for (const variant of Array.isArray(value.unaligned_variants) ? value.unaligned_variants : [])
    if (record(variant)) variant.activity_names = path(variant).map((step) => step.activity_name);
  delete value.move_list;
  delete value.step_list;
}
