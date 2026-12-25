// Round LM-C189: values a case gets on its way. A rating stands in the row of the last step, a reason for refusing in that of
// the refusal: neither can be why the case had waited before. "Cases with score under 3 where Quentin does the reply wait 9
// hours for it" is read the other way round: whoever waits long gives a low score, which late-outcomes.ts tells.
import type { AttributeBreakdown } from "./attribute-breakdown";
import type { Trace } from "./types";

/** Cases looked at, spread over the log, and those with a value that must come to a step for it to be judged by them. */
const SAMPLED = 3000, FEWEST = 10;

type GivenAfter = (step: number) => boolean;
interface WhenGiven { after: GivenAfter | null; /** Whether (nearly) all cases with a value got it in the row of the step, or later. */ with: GivenAfter; }
const NEARLY = 0.95;
const read = new WeakMap<readonly Trace[], Map<string, WhenGiven>>();

/** Of a column, whether most cases with a value got it only after they had first come to the step; null for one that most have from their first row on. */
export function givenAfter(traces: readonly Trace[], { level, key }: Pick<AttributeBreakdown, "level" | "key">): GivenAfter | null {
  return level === "case" ? null : givenOf(traces, key).after;
}
/** Of a column of the events, whether its values come with the step: a reason for refusing with the refusal. */
export const givenWith = (traces: readonly Trace[], key: string, step: number): boolean => givenOf(traces, key).with(step);

function givenOf(traces: readonly Trace[], key: string): WhenGiven {
  let columns = read.get(traces);
  if (!columns) read.set(traces, columns = new Map());
  let found = columns.get(key);
  if (found === undefined) columns.set(key, found = whenGiven(traces, key));
  return found;
}

function whenGiven(traces: readonly Trace[], key: string): WhenGiven {
  const every = Math.max(1, Math.ceil(traces.length / SAMPLED)), came = new Map<number, number>(), before = new Map<number, number>(), by = new Map<number, number>();
  let cases = 0, atFirst = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], given = events.findIndex(({ attributes }) => Boolean(attributes?.[key]));
    if (given < 0) continue;
    cases++;
    if (given === 0) atFirst++;
    const met = new Set<number>();
    events.forEach(({ activity }, at) => {
      if (met.has(activity)) return;
      met.add(activity);
      came.set(activity, (came.get(activity) ?? 0) + 1);
      if (at <= given) by.set(activity, (by.get(activity) ?? 0) + 1);
      if (at < given) before.set(activity, (before.get(activity) ?? 0) + 1);
    });
  }
  return {
    after: 2 * atFirst >= cases ? null : (step) => { const all = came.get(step) ?? 0; return all >= FEWEST && 2 * (before.get(step) ?? 0) > all; },
    with: (step) => 2 * atFirst < cases && cases >= FEWEST && (by.get(step) ?? 0) >= NEARLY * cases,
  };
}
