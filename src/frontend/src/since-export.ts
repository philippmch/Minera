// Round LM-C152: what became of the cases since the export before. A list that is exported every month holds the cases
// of the last one again, some steps further on. Compare put the two side by side as if they were two lots of cases, "116
// cases have their ids in both logs, and count in each", and whoever wanted to know which of last month's open cases are
// done by now, and which have not moved, had to look them up one by one.

import type { FlatCases, JoinedLogs } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { Measure } from "./timing-overview";

/** What a case of either export did since the earlier one ends. */
export type SinceKind =
  /** It started after the earlier export ends: over by now, or not yet. */
  | "newOver" | "newOpen"
  /** It is in the later export only, though it started before the earlier one ends. */
  | "missed"
  /** It was open in the earlier export: over by now; further on, but open; without a step since. */
  | "finished" | "moved" | "still"
  /** It was over, and went on after all. */
  | "again"
  /** It was open, and the later export does not hold it. */
  | "gone"
  /** It was over and is as it was. */
  | "asBefore";

export interface SinceExport {
  /** Which of the two joined logs is the earlier, and when it ends (ms). */
  earlier: 0 | 1;
  at: number;
  /** The cases of each kind by their place in the joined table: in the later log's part, those "gone" in the earlier one's. */
  cases: ReadonlyMap<SinceKind, readonly number[]>;
  /** The cases open in the earlier export. */
  wereOpen: number;
  /** How long those that finished since took from the earlier export's end, typically (seconds); null for none. */
  finishedAfter: number | null;
  /** The steps those without a step since stand at, most cases first. */
  stillAt: readonly { step: number; cases: number }[];
  /** Cases in both whose steps up to the earlier export's end are told differently by the two: something was entered or changed later. */
  changed: readonly number[];
}

/** An export goes on from another where this many of the earlier one's cases are in it again. */
const AGAIN = 0.02;
/** Times this far apart (ms) are one: a workbook keeps the seconds one of the two files left out. */
const SAME_TIME = 60_000;

/** The later export of the two, or null where neither goes on from the other: no cases in common, or both end at the same time. */
export function* sinceExportSlices({ table, sides }: Pick<JoinedLogs, "table" | "sides">, running: Uint8Array, measure: Measure): Slices<SinceExport | null> {
  const { offsets, steps, ends, ids } = table, size = ids.length, firstSize = sides.indexOf(2);
  if (firstSize <= 0) return null;
  const end = [-Infinity, -Infinity], first = new Float64Array(size).fill(NaN), last = new Float64Array(size).fill(NaN), lastStep = new Int32Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = ends[at];
    if (Number.isNaN(time)) continue;
    if (!(first[index] <= time)) first[index] = time;
    if (!(last[index] > time)) { last[index] = time; lastStep[index] = steps[at]; }
    if (time > end[sides[index] - 1]) end[sides[index] - 1] = time;
  } });
  if (!Number.isFinite(end[0]) || !Number.isFinite(end[1]) || Math.abs(end[0] - end[1]) <= SAME_TIME) return null;
  const earlier = end[0] < end[1] ? 0 : 1, at = end[earlier];
  const [earlyFrom, earlyTo, lateFrom, lateTo] = earlier === 0 ? [0, firstSize, firstSize, size] : [firstSize, size, 0, firstSize];
  const before = new Map<string, number>();
  for (let index = earlyFrom; index < earlyTo; index++) before.set(ids[index], index);
  const cases = new Map<SinceKind, number[]>(), changed: number[] = [], after: number[] = [], still = new Map<number, number>(), found = new Set<string>();
  const put = (kind: SinceKind, index: number) => { const own = cases.get(kind); if (own) own.push(index); else cases.set(kind, [index]); };
  yield* inChunks(lateTo - lateFrom, (from, to) => { for (let index = lateFrom + from; index < lateFrom + to; index++) {
    const open = running[index] !== 0, was = before.get(ids[index]);
    if (was === undefined) { put(first[index] <= at ? "missed" : open ? "newOpen" : "newOver", index); continue; }
    found.add(ids[index]);
    const on = last[index] > at;
    if (running[was] === 0) put(on ? "again" : "asBefore", index);
    else if (!open) { put("finished", index); if (on) after.push(measure(at, last[index])); }
    else if (on) put("moved", index);
    else { put("still", index); if (lastStep[index] >= 0) still.set(lastStep[index], (still.get(lastStep[index]) ?? 0) + 1); }
    if (toldOtherwise(was, index)) changed.push(index);
  } });
  if (found.size < Math.max(1, AGAIN * (earlyTo - earlyFrom))) return null;
  let wereOpen = 0;
  for (let index = earlyFrom; index < earlyTo; index++) if (running[index]) { wereOpen++; if (!found.has(ids[index])) put("gone", index); }
  const sorted = ascending(after);
  return {
    earlier, at, cases, wereOpen, changed, finishedAfter: sorted.length ? sorted[Math.ceil(0.5 * sorted.length) - 1] : null,
    stillAt: [...still].map(([step, count]) => ({ step, cases: count })).sort((a, b) => b.cases - a.cases || a.step - b.step),
  };

  /** Whether the later export has other steps up to `at` than the earlier one; what lies before its own first row was left out of it. */
  function toldOtherwise(was: number, now: number): boolean {
    const own = (index: number) => {
      const held: number[] = [];
      for (let place = offsets[index]; place < offsets[index + 1]; place++) if (ends[place] <= at + SAME_TIME && ends[place] >= first[now] - SAME_TIME) held.push(place);
      return held;
    };
    // Steps of one moment stand in any order; one of the very end may lie on either side of it.
    const left = own(now), sure = (place: number) => ends[place] < at - SAME_TIME;
    for (const place of own(was)) {
      const same = left.findIndex((other) => steps[other] === steps[place] && Math.abs(ends[other] - ends[place]) <= SAME_TIME);
      if (same >= 0) left.splice(same, 1); else if (sure(place)) return true;
    }
    return left.some(sure);
  }
}

const count = (value: number) => value.toLocaleString("en-US");
const casesText = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;

/** One line of what happened since: `keep` names its cases as a filter, where the later export holds them. */
export interface SinceRow { what: string; cases: readonly number[]; /** Of how many the share is told. */ of: number | null; more: string; keep: string | null; }

/** Steps named in a line. */
const STEPS_TOLD = 3;

/**
 * What happened since the earlier export, a line each. `day`: when it ends, in words; `filtered`: a log only part of
 * which is compared lacks cases for that reason, so nothing is said of those missing from it.
 */
export function sinceRows(since: SinceExport, names: readonly string[], { day, duration, filtered }: { day: string; duration: (seconds: number) => string; filtered: readonly [boolean, boolean] }): SinceRow[] {
  const of = (kind: SinceKind) => since.cases.get(kind) ?? [], rows: SinceRow[] = [], { wereOpen } = since;
  const put = (what: string, cases: readonly number[], share: number | null, more: string, keep: string | null) => { if (cases.length) rows.push({ what, cases, of: share, more, keep }); };
  const over = of("newOver"), open = of("newOpen"), [early, late] = since.earlier === 0 ? filtered : [filtered[1], filtered[0]];
  put("Started since", [...over, ...open].sort((a, b) => a - b), null, !over.length ? "none of them is over yet" : !open.length ? "all of them are over" : `${count(over.length)} of them ${over.length === 1 ? "is" : "are"} over, ${count(open.length)} still open`, `started after ${day}`);
  put("Open then, over now", of("finished"), wereOpen, since.finishedAfter === null ? "" : `half of them within ${duration(since.finishedAfter)}`, `open on ${day} and over since`);
  put("Open then, went on, still open", of("moved"), wereOpen, "", `open on ${day}, further on and still open`);
  const at = since.stillAt.slice(0, STEPS_TOLD).map(({ step, cases }) => `${count(cases)} at “${names[step]}”`), left = since.stillAt.length - at.length;
  put("Open then, no step since", of("still"), wereOpen, `${at.join(", ")}${left > 0 ? ` and ${count(left)} other ${left === 1 ? "step" : "steps"}` : ""}`, `open on ${day} and without a step since`);
  if (!late) put("Open then, not in the later export", of("gone"), wereOpen, "what came of them cannot be told", null);
  put("Over then, went on after all", of("again"), null, "", `over on ${day} and gone on since`);
  if (!early) put("Only in the later export, though started before", of("missed"), null, "", `missing from the export of ${day}`);
  put("With other steps before that day than the earlier export has", since.changed, null, "entered or changed afterwards", `changed afterwards for the time up to ${day}`);
  return rows;
}

/** The case counts in a sentence for a heading: "43 of the 60 cases open then are over now". */
export const sinceHead = ({ cases, wereOpen }: SinceExport): string => {
  const over = cases.get("finished")?.length ?? 0;
  return wereOpen ? `${count(over)} of the ${casesText(wereOpen)} open then ${over === 1 ? "is" : "are"} over now` : "no case was open then";
};

/** For the workbook: the lines, and each case with what it did since. */
export function sinceTables(rows: readonly SinceRow[], table: Pick<FlatCases, "ids">): SheetTable[] {
  return rows.length ? [
    { name: "Since the earlier export", columns: [{ header: "" }, { header: "Cases", kind: "count" }, { header: "Share", kind: "percent" }, { header: "" }], rows: rows.map(({ what, cases, of, more }) => [what, cases.length, of ? cases.length / of : null, more]) },
    { name: "Cases since then", columns: [{ header: "Case" }, { header: "Since the earlier export" }], rows: rows.flatMap(({ what, cases }) => cases.map((index) => [table.ids[index], what])) },
  ] : [];
}
