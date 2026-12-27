// The columns some cases have no value in, where the case is told by that from the start: an invoice without an order
// number, a request without a budget code. Read by the findings of a log (combined-causes.ts, round LM-C161) and, since
// round LM-C163, by Compare: "What kind of cases they are" listed the values each side has, and of the blocked invoices
// nobody learned that two thirds came without an order number.
import { caseValues, saysNothing, type AttributeBreakdown } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import { givenAtTheEnd } from "./given-late";
import { cellAt } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export interface MissingValues {
  /** The column as the breakdowns name it ("case:PO Number", "event:PO Number"), and its name. */
  id: string;
  key: string;
  /** 1 for each case without a value, and how many they are. */
  lacks: Uint8Array;
  lacking: number;
  /** Other columns the same cases lack. */
  also: string[];
  /** Round LM-C181: the one value the others have ("Yes"), where there is only one. */
  only?: string;
}

/**
 * Round LM-C181: "Receipt missing" says "Yes" for one report in five and nothing for the others: "5% of the cases with no
 * Receipt Missing go through “Sent back”, 57% of the others" had to be read twice. Where fewer cases have a value than lack
 * one, it is those that have it that are told of.
 */
export const fewerGiven = ({ lacks, lacking }: Pick<MissingValues, "lacks" | "lacking">): boolean => lacks.length - lacking < lacking;

/** Cases with and without a value a column must have to be told of. */
const FEWEST = 30;

/** The columns with cases on either side, each set of cases once. "n/a" and the like are no value. */
export function* missingValueSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[]): Slices<MissingValues[]> {
  const size = traces.length, found: MissingValues[] = [];
  for (const entry of columns) {
    yield;
    // One that is given everywhere, but for values that say there is none ("n/a"); a number of its own for each case is not listed.
    if (size - entry.cases < FEWEST && entry.values.length && !entry.values.some(({ value }) => saysNothing(value))) continue;
    const valueOf = caseValues(traces, entry), lacks = new Uint8Array(size);
    let lacking = 0, given = 0, first = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const value = valueOf(index);
      if (!value || saysNothing(value)) { lacks[index] = 1; lacking++; continue; }
      given++;
      if (entry.level === "case") { first++; continue; }
      // Round OR: of a big log's first event this column alone, not all of them.
      const [begin] = traces[index].events;
      if (begin && cellAt(begin, entry.key)) first++;
    } });
    // One that is filled in on the way says how far a case got.
    // Round LM-C212: so does one written into every row of a case once it is over: "100% of them are cases with no stars", of the orders cancelled.
    if (lacking < FEWEST || given < FEWEST || first < 0.95 * given || givenAtTheEnd(traces, entry)) continue;
    const values = entry.values.filter(({ value }) => !saysNothing(value));
    tellOnce(found, { id: `${entry.level}:${entry.key}`, key: entry.key, lacks, lacking, also: [], ...(values.length === 1 && !entry.more && !values[0].band && !values[0].period ? { only: values[0].label } : {}) });
  }
  return found;
}

/** Columns the same cases lack are one. */
function tellOnce(found: MissingValues[], next: MissingValues): void {
  const { lacks, lacking } = next, same = found.find((other) => { let differ = 0; for (let index = 0; index < lacks.length; index++) if (other.lacks[index] !== lacks[index]) differ++; return differ <= 0.02 * lacking; });
  if (same) same.also.push(next.key); else found.push(next);
}

/** Round LM-C164: the same of cases whose rows are not at hand: those a filter leaves out, and those of another log. */
export function* missingInTable({ gaps, ids }: Pick<FlatCases, "gaps" | "ids">): Slices<MissingValues[]> {
  const found: MissingValues[] = [];
  for (const [id, lacks] of gaps ?? []) {
    if (!lacks) continue;
    yield;
    const lacking = lacks.reduce((sum, one) => sum + one, 0), at = id.indexOf(":");
    if (lacking >= FEWEST && ids.length - lacking >= FEWEST) tellOnce(found, { id, key: id.slice(at + 1), lacks, lacking, also: [] });
  }
  return found;
}
