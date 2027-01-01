// Round LM-C356: the path most cases take, where the log's most common one is that of cases it shows only a part of.
//
// Of a clinic's appointments from June to August "30% of the cases take the most common path (Referral received → Appointment
// booked)" stood in "In short": those are the patients whose appointment is still to come. Nobody's visit goes that way. Of a
// housing association's arrears it was "Paid in full", the last step of cases begun before the log. The path told is that of the
// cases the log shows from start to end there.

import { RUNNING } from "./case-target";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";
import type { MineraExport } from "./types";
import { underWaySlices } from "./under-way";

/** Cases seen from start to end, at least, and the part of all: of matters that take months the few a log of ten weeks has whole are those declined at once. */
const WHOLE = 30, PART = 0.2;

export interface WholePath {
  /** The cases the log shows from start to end, and those of them that take the path most of them take. */
  cases: number;
  count: number;
  activities: number[];
  /** How many paths they take, and how many of these four in five of them. */
  paths: number;
  covering: number;
}

/** Whether hardly two cases go the same way: that is then told, and it holds of cases seen in part as well. */
export const ownPaths = ({ variants, trace_count }: Pick<MineraExport, "variants" | "trace_count">): boolean =>
  variants.length > 0 && variants[0].count < 0.05 * trace_count && variants.length >= 0.5 * trace_count;

/** Whether the log's most common path ends with a step most cases go on from, or begins with one most come to from another: by the paths alone. */
export function topMayBeCut(data: Pick<MineraExport, "variants" | "trace_count">): boolean {
  const { variants } = data, top = variants[0]?.activities;
  if (!top?.length || variants.length < 2 || ownPaths(data)) return false;
  const first = top[0], last = top[top.length - 1];
  let withFirst = 0, begin = 0, withLast = 0, end = 0;
  for (const { activities, count } of variants) {
    if (activities.includes(first)) { withFirst += count; if (activities[0] === first) begin += count; }
    if (activities.includes(last)) { withLast += count; if (activities[activities.length - 1] === last) end += count; }
  }
  return 2 * begin < withFirst || 2 * end < withLast;
}

/** Null where the most common path is one that cases take from start to end; "untold" where it is not, and too few are seen whole to say which is. */
export function* wholePathSlices({ table, running }: Pick<LogCases, "table" | "running">, data: Pick<MineraExport, "variants" | "trace_count">): Slices<WholePath | "untold" | null> {
  if (!topMayBeCut(data)) return null;
  const { offsets, steps, ids } = table, top = data.variants[0], name = top.activities.join(), halfway = new Set((yield* underWaySlices(table))?.halfway), ways = new Map<string, number>();
  let cases = 0, cut = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (offsets[index] === offsets[index + 1]) continue;
    const part = running[index] === RUNNING || halfway.has(index), length = offsets[index + 1] - offsets[index];
    if (part && length !== top.activities.length) continue;
    const way = steps.subarray(offsets[index], offsets[index + 1]).join();
    if (part) { if (way === name) cut++; continue; }
    cases++;
    ways.set(way, (ways.get(way) ?? 0) + 1);
  } });
  if (2 * cut <= top.count) return null;
  if (cases < WHOLE || cases < PART * ids.length) return "untold";
  const all = [...ways].sort((a, b) => b[1] - a[1]), [way, count] = all[0];
  let covering = 0, sum = 0;
  while (sum < 0.8 * cases) sum += all[covering++][1];
  return { cases, count, activities: way.split(",").map(Number), paths: all.length, covering };
}
