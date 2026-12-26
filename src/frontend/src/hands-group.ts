// Round LM-C214: whom a step waits for longer, by the team they are.
//
// "“Medical review” waits longer for Dr Cole (typically 6 days) and Dr Dahl (6 days) than for the others who do it (3 days)"
// stood above "Cases with Staff group “Medical North” on “Medical review” take longer: … Most of that is the wait from “Request
// records” to “Medical review”: 6 days, the others 3 days". The two doctors are that group: one finding, told once and by both names.
import { saysNothing, type DurationStandOut, type WaitStandOut } from "./attribute-breakdown";
import { cellAt } from "./lean-cases";
import type { SlowHands } from "./resource-waits";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";
import { columnWords } from "./path-reasons";

/** The step, the column and its value that these people are, in the steps' order of the log. */
export interface HandsGroup { step: number; key: string; value: string; }

/** The part of the times either did the step that both did. */
const THE_SAME = 0.95;

/** The value read on the step that nobody but these people have there; null where there is none. */
export function* handsGroupSlices(traces: readonly Trace[], slow: SlowHands, longer: readonly DurationStandOut[], waiting: readonly WaitStandOut[]): Slices<HandsGroup | null> {
  const found = [...longer.filter((item) => item.step === slow.step), ...waiting.filter((item) => item.onStep && item.step === slow.step)].filter(({ key, value }) => key !== "org:resource" && !saysNothing(value));
  const asked = [...new Map(found.map(({ key, value }) => [`${key}\u0000${value}`, { step: slow.step, key, value }])).values()];
  if (!asked.length) return null;
  const people = new Set(slow.people.map(({ name }) => name)), both = asked.map(() => 0), either = asked.map(() => 0);
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const event of traces[index].events) {
    if (event.activity !== slow.step) continue;
    const theirs = people.has(event.resource?.trim().toLowerCase() ?? "");
    asked.forEach(({ key, value }, at) => { const own = cellAt(event, key) === value; if (own || theirs) either[at]++; if (own && theirs) both[at]++; });
  } });
  const at = asked.findIndex((_, place) => either[place] > 0 && both[place] >= THE_SAME * either[place]);
  return at < 0 ? null : asked[at];
}

/** The same for each step somebody keeps waiting. */
export function* handsGroupsSlices(traces: readonly Trace[], slow: readonly SlowHands[], longer: readonly DurationStandOut[], waiting: readonly WaitStandOut[]): Slices<HandsGroup[]> {
  const out: HandsGroup[] = [];
  for (const item of slow) { const group = yield* handsGroupSlices(traces, item, longer, waiting); if (group) out.push(group); }
  return out;
}

export const isHandsGroup = (group: HandsGroup | null | undefined, item: { step: number | null; key: string; value: string }): boolean => group != null && item.step === group.step && item.key === group.key && item.value === group.value;

/** " Both belong to Staff group “Medical North”.": after the sentence that names them; of one person nothing is added. */
export const handsGroupWords = ({ key, value }: HandsGroup, people: number): string => people < 2 ? "" : ` ${people === 2 ? "Both" : "They"} belong to ${columnWords(key)} “${value}”.`;
