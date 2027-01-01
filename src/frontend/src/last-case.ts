// Round LM-C349: what the last case of the same customer, patient or machine was like.
//
// Who did not come to the last appointment stays away from the next one in 45% of the cases, the others in 8%; a lift repaired by the partner last time
// needs an engineer now; whoever had an application turned down is looked at by hand. That there had been an earlier case was told (cases-again.ts), and
// how long ago: "20% of the cases that are not the first with the same Client …". What matters is what happened in it, as far as it had come when this one began.
import type { AttributeBreakdown } from "./attribute-breakdown";
import { codedColumn } from "./event-codes";
import { cellAt } from "./lean-cases";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** What is asked of it: whether it had come to a step, or what it last had in a column. */
export type AskedOfLast = { step: string } | { column: string; value: string };
/** Of each case, by its place, a bit for each of `asked` that is so of the last one; 0 where there is none. `lasting`: the columns that have the same value for nearly all cases of a customer. */
export interface LastWas { asked: readonly AskedOfLast[]; was: Uint32Array; /** Round LM-C350: of the last two together, of the steps asked only; 0 where there were not two. */ both: Uint32Array; lasting: readonly string[]; }

/** What is asked at most: a bit each. Steps, columns, and different values one may have. */
export const MOST_ASKED = 32;
const MOST_STEPS = 16, MOST_COLUMNS = 6, MOST_VALUES = 12;
/** The cases it must be so of, and the part of all it may be so of. */
const FEWEST = 30, USUAL = 0.8;
/** A column that has one value for (nearly) all cases of a customer says something of the customer, not of the last case. */
const ALWAYS = 0.9;
/** What must be left of a difference among those with the same value of such a column, and columns looked at. */
const LEFT = 0.5, MOST_OWN = 8, MOST_DIFFERENT = 20;
/** Cases looked at for whether a column is such a one. */
const SAMPLED = 20_000;

type Column = Pick<AttributeBreakdown, "key" | "level">;
const kindsBeside = (breakdowns: readonly AttributeBreakdown[], entry: Column): AttributeBreakdown[] => breakdowns.filter((own) => own.key !== entry.key && isKind(own, MOST_DIFFERENT)).slice(0, MOST_OWN);
const isKind = (entry: AttributeBreakdown, most: number): boolean => !entry.numeric && !entry.dates && !entry.list && !entry.restates && entry.distinct > 1 && entry.distinct <= most && entry.values.length > 1;

/** What a case has in a column, as far as `until` (ms): its last value by then. */
function readerOf(traces: readonly Trace[], { offsets, ends }: LogCases["table"], { key, level }: Column): (index: number, until: number) => string {
  const coded = level === "event" ? codedColumn(traces, key) : null, texts = coded && ["", ...coded.texts.map((text) => text.trim())];
  return (index, until) => {
    if (level === "case") return String(traces[index].attributes?.[key] ?? "").trim();
    const { events } = traces[index], first = offsets[index];
    for (let at = offsets[index + 1] - 1; at >= first; at--) {
      if (!(ends[at] <= until)) continue;
      const text = texts ? texts[coded!.codes[at]] : cellAt(events[at - first], key)?.trim();
      if (text) return text;
    }
    return "";
  };
}

/** `last`: the case before each with the same value of `entry`, -1 for none; `starts`: when each began. */
export function* lastWasSlices(traces: readonly Trace[], table: LogCases["table"], { last, starts }: { last: Int32Array; starts: Float64Array }, entry: Column, breakdowns: readonly AttributeBreakdown[]): Slices<LastWas> {
  const { names, offsets, steps, ends } = table, size = last.length, seen = new Int32Array(names.length).fill(-1), through = new Int32Array(names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; } });
  const some = names.map((_, step) => step).filter((step) => through[step] >= FEWEST && through[step] <= USUAL * size).sort((a, b) => through[b] - through[a]).slice(0, MOST_STEPS);
  const asked: AskedOfLast[] = some.map((step) => ({ step: names[step] })), bitOf = new Uint32Array(names.length), was = new Uint32Array(size), both = new Uint32Array(size);
  some.forEach((step, bit) => { bitOf[step] = 1 << bit; });
  const columns = breakdowns.filter((own) => own.key !== entry.key && isKind(own, MOST_VALUES)).slice(0, MOST_COLUMNS).flatMap((own) => {
    const kinds = new Map<string, number>();
    for (const { value, cases } of own.values) if (asked.length < MOST_ASKED && value && cases >= FEWEST && cases <= USUAL * size) { kinds.set(value, 1 << asked.length); asked.push({ column: own.key, value }); }
    return kinds.size ? [{ kinds, read: readerOf(traces, table, own) }] : [];
  });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (last[index] >= 0) {
    const before = last[index], until = starts[index];
    const stepsBy = (one: number) => { let own = 0; for (let at = offsets[one]; at < offsets[one + 1]; at++) if (ends[at] <= until) own |= bitOf[steps[at]]; return own; };
    let bits = stepsBy(before);
    if (bits && last[before] >= 0) both[index] = bits & stepsBy(last[before]);
    for (const { kinds, read } of columns) bits |= kinds.get(read(before, until)) ?? 0;
    was[index] = bits;
  } });
  const later = Int32Array.from(last.keys()).filter((index) => last[index] >= 0), stride = Math.max(1, Math.ceil(later.length / SAMPLED)), lasting: string[] = [];
  for (const own of kindsBeside(breakdowns, entry)) {
    const read = readerOf(traces, table, own);
    let looked = 0, same = 0;
    for (let at = 0; at < later.length; at += stride) { looked++; same += Number(read(later[at], Infinity) === read(last[later[at]], Infinity)); }
    if (same >= ALWAYS * looked) lasting.push(own.key);
    yield;
  }
  return { asked, was, both, lasting };
}

/**
 * Whether what comes of the cases is not the last one's doing but the customer's: the South cancels more, and who is in the South was there the last time
 * as well. `cases`: those with an earlier one; `side`, `does`: of each whether the last one was so, and whether it came to this.
 */
export function* saidByOwnSlices(traces: readonly Trace[], table: LogCases["table"], lasting: readonly string[], cases: Int32Array, side: Uint8Array, does: Uint8Array, breakdowns: readonly AttributeBreakdown[], entry: Column, asked?: AskedOfLast): Slices<boolean> {
  const gap = gapWithin(new Map([["", Array.from(cases.keys())]]), side, does);
  for (const own of kindsBeside(breakdowns, entry).filter(({ key }) => lasting.includes(key) || asked !== undefined && "column" in asked && asked.column === key)) {
    const read = readerOf(traces, table, own), groups = new Map<string, number[]>();
    for (let one = 0; one < cases.length; one++) { const value = read(cases[one], Infinity), group = groups.get(value); if (group) group.push(one); else groups.set(value, [one]); }
    yield;
    if (!(gapWithin(groups, side, does) >= LEFT * gap)) return true;
  }
  return false;
}

/** How much more often the one side does it than the other among those of one group each; NaN where no group has both. */
function gapWithin(groups: ReadonlyMap<string, readonly number[]>, side: Uint8Array, does: Uint8Array): number {
  let weight = 0, sum = 0;
  for (const group of groups.values()) {
    const of = [0, 0], held = [0, 0];
    for (const one of group) { of[side[one]]++; held[side[one]] += does[one]; }
    if (!of[0] || !of[1]) continue;
    const weighs = of[0] * of[1] / (of[0] + of[1]);
    weight += weighs; sum += weighs * (held[1] / of[1] - held[0] / of[0]);
  }
  return sum / weight;
}
