/** Round LM-C148: how the parts of a POWL model's partial order follow each other, to be shown as they run rather than as pairs of numbers. */
export interface OrderRow {
  /** The parts that can run side by side at this point, each with the parts it waits for where these are not all of the rows above. */
  parts: { child: number; after: number[] | null }[];
}

/** The parts in rows, each part in the first row above which all it waits for stands. Null for an order that goes round in a circle. */
export function orderRows(count: number, order: readonly { source: number; target: number }[]): OrderRow[] | null {
  const before = Array.from({ length: count }, () => new Set<number>());
  for (const { source, target } of order) if (source >= 0 && source < count && target >= 0 && target < count) before[target].add(source);
  const row = new Array<number>(count).fill(-1), all = before.map((own) => new Set(own));
  for (let placed = 0; placed < count;) {
    const next = before.flatMap((own, child) => row[child] < 0 && [...own].every((other) => row[other] >= 0) ? [child] : []);
    if (!next.length) return null;
    for (const child of next) for (const other of before[child]) for (const earlier of all[other]) all[child].add(earlier);
    const at = next.map((child) => Math.max(-1, ...[...before[child]].map((other) => row[other])) + 1);
    next.forEach((child, index) => { row[child] = at[index]; });
    placed += next.length;
  }
  const rows: OrderRow[] = [];
  row.forEach((at, child) => {
    const above = row.filter((other) => other < at).length;
    // What it waits for directly: "after 2", not "after 1, 2" where 2 itself comes after 1.
    const direct = [...all[child]].filter((other) => ![...all[child]].some((later) => all[later].has(other))).sort((a, b) => a - b);
    (rows[at] ??= { parts: [] }).parts.push({ child, after: all[child].size === above ? null : direct });
  });
  return rows;
}
