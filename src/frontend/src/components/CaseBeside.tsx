import { useMemo } from "react";
import { besideSlices, longerWords } from "../case-beside";
import { caseSpanSlices } from "../case-groups";
import { logCasesSlices } from "../over-time";
import { SLICED_EVENTS } from "../slices";
import type { MineraExport, Trace } from "../types";
import { useDurations } from "./CasesLike";
import { useSliced } from "./useSliced";

/** Round QP: an opened case held against those that went as it did, in a sentence or two: how long they took, and where this one lost its time. */
export function CaseBeside({ data, traces, id, logEnd }: { data: MineraExport; traces: readonly Trace[]; id: string; logEnd: number | null }) {
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), { measure, words } = useDurations(data, traces);
  const beside = useSliced(function* () {
    const cases = yield* logCasesSlices(traces, names, logEnd), { seconds } = yield* caseSpanSlices(cases.table, measure), index = cases.table.ids.indexOf(id);
    return index < 0 ? null : yield* besideSlices(cases, seconds, index, measure);
  }, [traces, names, id, logEnd, measure], data.event_count < SLICED_EVENTS);
  if (!beside) return null;
  const { near, facts: { own, median, quicker, timed }, longer, stays } = beside, many = near.cases.length, same = near.cases.filter(({ alike }) => alike === 1).length;
  // Of 100 the same way it is "the 100 cases nearest in time that went the same way".
  const those = same === many ? near.same > many ? `the ${many} cases nearest in time that went the same way` : `the ${many} cases that went the same way` : `the ${many} cases that went much the same way`;
  if (near.running) return !stays ? null : <p className="case-beside">{sentence(those)} typically left “{stays.step}” after {words(stays.typical)}; this one has been there for {words(stays.seconds)}{stays.sooner === stays.of ? ", longer than all of them" : stays.sooner > 0.75 * stays.of ? `, longer than ${stays.sooner} of them` : ""}.</p>;
  if (own === null || median === null || !(median > 0)) return null;
  const much = own > 1.25 * median ? quicker === timed ? ", longer than all of them" : `, longer than ${quicker} of them` : own < 0.75 * median ? quicker === 0 ? ", less than any of them" : `, less than ${timed - quicker} of them` : ", about as long";
  return <p className="case-beside">{sentence(those)} typically took {words(median)}; this one took {words(own)}{much}.{longer.length > 0 && <> {sentence(longer.map((one) => longerWords(one, words)).join("; "))}.</>}</p>;
}
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
