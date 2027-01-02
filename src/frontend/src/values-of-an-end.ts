// Round SW: the values a case is given as it ends.
//
// An order has the Reason "Too slow" once it is cancelled. "58% of the cases with Reason “Too slow” started in Jan to Feb went through “Router delivered”, all of those before and after", and "5% of the cases
// with Area “Old town” and Reason “Too slow” go through “Permit granted”; with only the first of the two it is 100%", are how far those got that were given up. A column that holds the reasons of several
// steps is asked value by value (`late` of case-columns.ts and given-late.ts ask for all of its values at once).
import type { FlatCases } from "./flat-cases";
import { NO_VALUE } from "./case-columns";
import { cellAt } from "./lean-cases";
import { placeList } from "./number-list";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** The part of a value's cases that must have it only later than their first step, and end with one and the same. Of the cases without any value given so at that end no more than the rest may end there, and that many there must be. */
const CAME_WITH_ITS_END = 0.9;
/** Cases looked at before it is asked whether the rest need to be. */
const A_PART = 4_096;

/** Of each of these lists of cases, which have a value of the column (one of the steps') each: whether that came with the step they end with. */
export function* givenAsTheyEnd(lists: readonly { key: string; cases: Int32Array }[], traces: readonly Trace[], { offsets, steps, names }: Pick<FlatCases, "offsets" | "steps" | "names">): Slices<boolean[]> {
  const size = offsets.length - 1, all = new Int32Array(names.length), ends: ({ end: number; most: number } | null)[] = [];
  if (!lists.length) return [];
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (offsets[index] < offsets[index + 1]) all[steps[offsets[index + 1] - 1]]++; });
  for (const { key, cases } of lists) {
    const last = new Int32Array(names.length);
    let later = 0, sooner = 0;
    // Round TF: of most columns it is clear after one case in twenty that their values come with the first step.
    const mayBe = () => cases.length - sooner >= CAME_WITH_ITS_END * cases.length;
    for (let low = 0; low < cases.length && mayBe(); low += A_PART) yield* inChunks(Math.min(A_PART, cases.length - low), (from, to) => { for (let at = low + from; at < low + to; at++) { const index = cases[at]; if (offsets[index] === offsets[index + 1]) continue; last[steps[offsets[index + 1] - 1]]++; if (!cellAt(traces[index].events[0], key)) later++; else sooner++; } });
    const most = last.reduce((best, count) => Math.max(best, count), 0);
    ends.push(cases.length > 0 && mayBe() && Math.min(later, most) >= CAME_WITH_ITS_END * cases.length ? { end: last.indexOf(most), most } : null);
  }
  // Who cancels says "Too slow" or "Too dear": each of the two is held against those who say neither.
  return ends.map((own, at) => {
    if (!own) return false;
    let given = 0, there = 0;
    lists.forEach(({ key, cases }, other) => { if (key === lists[at].key && ends[other]?.end === own.end) { given += cases.length; there += ends[other].most; } });
    return size - given >= (1 - CAME_WITH_ITS_END) * size && all[own.end] - there <= (1 - CAME_WITH_ITS_END) * (size - given);
  });
}

/**
 * "All cases with Reason “Too slow” go through “Order cancelled”, none of the others" was among the first lines, as all of these leave the usual way: the reason is asked for as the order is cancelled.
 * Whether a value of a column (by its label or key) is one its cases are given as they end.
 */
export function* saysHowItEnded(table: FlatCases, traces: readonly Trace[]): Slices<(value: string, label: string) => boolean> {
  const lists: { key: string; label: string; value: string; cases: Int32Array }[] = [];
  for (const [id, { label, values, of, tells }] of table.columns ?? []) if (tells && id.startsWith("event:")) {
    const own = values.map(() => placeList());
    yield* inChunks(of.length, (from, to) => { for (let index = from; index < to; index++) if (of[index] !== NO_VALUE) own[of[index]].push(index); });
    values.forEach((value, at) => { lists.push({ key: id.slice(6), label, value, cases: own[at].all() }); });
  }
  const given = yield* givenAsTheyEnd(lists, traces, table), ended = lists.filter((_, at) => given[at]);
  return (value, label) => ended.some((own) => own.value === value && (own.label === label || own.key === label));
}
