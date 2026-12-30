// Round QC: the cases that had begun before a log's time does, when the cases started before a day are set beside those since.
//
// "All events since May" has of the cases under way on 1 May their later steps only (under-way.ts), "all cases closed since May" only
// those that were still open then, the slow ones (carried-over.ts). Both stand among the cases that started first, so that those "before
// 1 July" read a third quicker than those since, or half as slow again, where nothing had changed. They are left out on both sides, and
// that is said beside the figures.

import { carriedOverSlices } from "./carried-over";
import { caseSpanSlices } from "./case-groups";
import { calendarSeconds } from "./calendar-seconds";
import type { CaseSides, Pair } from "./compare";
import type { FlatCases } from "./flat-cases";
import type { Slices } from "./slices";
import { underWaySlices } from "./under-way";

/** Cases that must be left on either side for the others to be left out. */
const LEFT = 30;

export interface BegunBefore {
  /** The sides without them; the ones given where too few would be left. */
  sides: CaseSides;
  /** What a reader is to know of them, null where there are none. */
  note: string | null;
  /** Round QD: too few would be left, and this is why how long cases take does not compare. */
  why?: string;
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** `names`: how the two sides are called ("cases that started before 1 Jul"). */
export function* begunBeforeSlices(table: FlatCases, sides: CaseSides, names: Pair<string>): Slices<BegunBefore> {
  const underWay = yield* underWaySlices(table), carried = underWay ? null : yield* carriedOverSlices(yield* caseSpanSlices(table, calendarSeconds), table);
  const cases = underWay?.halfway ?? carried?.cases, own = sides.slice(), gone = [0, 0], left = [0, 0];
  if (!cases) return { sides, note: null };
  for (const index of cases) if (own[index]) { gone[own[index] - 1]++; own[index] = 0; }
  if (!gone[0] && !gone[1]) return { sides, note: null };
  for (const side of own) if (side) left[side - 1]++;
  const many = gone[0] + gone[1], one = many === 1, counted = `${many.toLocaleString("en-US")} ${one ? "case" : "cases"}`;
  if (Math.min(...left) >= LEFT) return { sides: own, note: underWay
    ? `${counted} that ${one ? "was" : "were"} already under way when the log begins ${one ? "is" : "are"} left out here: the log lacks ${one ? "its" : "their"} first steps.`
    : `${counted} that began before the log's own time ${one ? "is" : "are"} left out here: of the cases from then it has only those that were still open${carried?.by ? ` when its “${carried.by}” begins` : ""}, the slow ones.` };
  // Of the side they are the larger part of.
  const most = names[gone[0] * (gone[1] + left[1]) >= gone[1] * (gone[0] + left[0]) ? 0 : 1], manyOf = `Many ${most.startsWith("the ") ? "of " : ""}${most}`;
  return { sides, note: null, why: underWay
    ? `${lowerFirst(manyOf)} were already under way when the log begins, and it lacks their first steps`
    : `${lowerFirst(manyOf)} began before the log's own time, which has only the slow ones of those` };
}
