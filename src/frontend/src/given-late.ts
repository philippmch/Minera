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
  return (level === "case" ? null : givenOf(traces, key).after) ?? comesWith(traces, level, key)?.after ?? null;
}

/** Round LM-C199: whether the values of a column came with the step the cases with one end with: "Closed Lost Reason" is no reason for how long a deal took. */
export const givenAtTheEnd = (traces: readonly Trace[], { level, key }: Pick<AttributeBreakdown, "level" | "key">): boolean => (comesWith(traces, level, key)?.last ?? false) || asItEnds(traces, level, key);

const ending = new WeakMap<readonly Trace[], Map<string, boolean>>();
/** Ends a reason may be given with, and the part of the cases with one that must end there for it to be one of them. */
const MOST_ENDS = 6, AN_END = 0.02;
/**
 * Round TE: a quote's "Close Reason" is given as it is lost, as it expires and as a lead is disqualified: three ends, and "100% of the cases with Close Reason “Lost on price” end with “Lost”, none of the
 * others; also with “Kept old machine” (100%) …" was the second line of 135,000 of them. Whether (nearly) all cases with a value get it in their last row, or end with one of a few steps that (nearly) none
 * without a value come to.
 */
function asItEnds(traces: readonly Trace[], level: AttributeBreakdown["level"], key: string): boolean {
  let columns = ending.get(traces);
  if (!columns) ending.set(traces, columns = new Map());
  const id = `${level}:${key}`, known = columns.get(id);
  if (known !== undefined) return known;
  const every = Math.max(1, Math.ceil(traces.length / SAMPLED)), lasts = new Map<number, number>(), without: Trace[] = [];
  let given = 0, inLast = 0, atOnce = 0;
  for (let index = 0; index < traces.length; index += every) {
    const trace = traces[index], { events } = trace, at = level === "case" ? trace.attributes?.[key] ? 0 : -1 : events.findIndex(({ attributes }) => Boolean(attributes?.[key]));
    if (at < 0) { without.push(trace); continue; }
    if (!events.length) continue;
    given++;
    if (level === "event" && at > 0 && at === events.length - 1) inLast++;
    // A ward is known as the patient comes, and nobody without one comes to a bed: nor is it known of a case's own column when it was given.
    if (level === "case" || at === 0) atOnce++;
    const last = events[events.length - 1].activity;
    lasts.set(last, (lasts.get(last) ?? 0) + 1);
  }
  const ends = new Set([...lasts].filter(([, count]) => count >= AN_END * given).map(([step]) => step)), there = [...ends].reduce((sum, step) => sum + lasts.get(step)!, 0);
  const apart = () => atOnce <= (1 - NEARLY) * given && without.length >= Math.max(FEWEST, (1 - NEARLY) * (given + without.length)) && ends.size <= MOST_ENDS && there >= NEARLY * given && without.filter(({ events }) => events.some(({ activity }) => ends.has(activity))).length <= (1 - NEARLY) * without.length;
  const found = given >= Math.max(FEWEST, (1 - NEARLY) * (given + without.length)) && (inLast >= NEARLY * given || apart());
  columns.set(id, found);
  return found;
}

/**
 * Round LM-C286: whether the values of a column came with a step on the way that not all cases come to: a loan has a courier once it is shipped, a
 * removal its days of notice once it is booked. "100% of the cases with no Lead days end with “Quote declined”" and "since August 78% of the
 * cases without Courier go through “Approved”, 1% before" (of those not shipped yet) say no more than that these did not get there.
 */
export const cameWithAStep = (traces: readonly Trace[], column: Pick<AttributeBreakdown, "level" | "key">): boolean => stepItCameWith(traces, column) !== null;
/** The step, null where the values came with none. */
export const stepItCameWith = (traces: readonly Trace[], { level, key }: Pick<AttributeBreakdown, "level" | "key">): number | null => comesWith(traces, level, key)?.step ?? null;

interface ComesWith { step: number; after: GivenAfter; last: boolean; }
const along = new WeakMap<readonly Trace[], Map<string, ComesWith | null>>();
/**
 * Round LM-C199: a table with a row a case, and one that writes a column in all rows of a case, does not show when a value came. But only the lost
 * deals have a "Closed Lost Reason", and all of them do: it came as they were lost, and "17% of the cases with Closed Lost Reason “No answer” go
 * through “Proposal sent”, 100% of the others", the first line of 2,800 deals, has it the wrong way round. So where (nearly) all cases with
 * a value go through a step that (nearly) none without one do, the values came with that step, after those that come before it.
 */
function comesWith(traces: readonly Trace[], level: AttributeBreakdown["level"], key: string): ComesWith | null {
  let columns = along.get(traces);
  if (!columns) along.set(traces, columns = new Map());
  const id = `${level}:${key}`, known = columns.get(id);
  if (known !== undefined) return known;
  const every = Math.max(1, Math.ceil(traces.length / SAMPLED)), through = [new Map<number, number>(), new Map<number, number>()], cases = [0, 0], own: Trace[] = [];
  const add = (map: Map<number, number>, step: number) => map.set(step, (map.get(step) ?? 0) + 1);
  for (let index = 0; index < traces.length; index += every) {
    const trace = traces[index], one = Number(level === "case" ? Boolean(trace.attributes?.[key]) : trace.events.some(({ attributes }) => Boolean(attributes?.[key])));
    cases[one]++;
    if (one) own.push(trace);
    for (const step of new Set(trace.events.map(({ activity }) => activity))) add(through[one], step);
  }
  const share = (one: number, step: number) => (through[one].get(step) ?? 0) / cases[one];
  const steps = Math.min(...cases) < Math.max(FEWEST, (1 - NEARLY) * (cases[0] + cases[1])) ? [] : [...through[1].keys()].filter((step) => share(1, step) >= NEARLY && share(0, step) <= 1 - NEARLY).sort((a, b) => share(1, b) - share(0, b) - share(1, a) + share(0, a));
  let found: ComesWith | null = null;
  if (steps.length) {
    const all = new Map<number, number>(), before = new Map<number, number>();
    let ends = 0;
    for (const { events } of own) {
      if (events[events.length - 1]?.activity === steps[0]) ends++;
      const came = events.findIndex(({ activity }) => activity === steps[0]), met = new Set<number>();
      if (came >= 0) events.forEach(({ activity }, at) => { if (met.has(activity)) return; met.add(activity); add(all, activity); if (at < came) add(before, activity); });
    }
    found = { step: steps[0], last: ends >= NEARLY * own.length, after: (step) => (all.get(step) ?? 0) >= FEWEST && 2 * (before.get(step) ?? 0) > all.get(step)! };
  }
  columns.set(id, found);
  return found;
}
/**
 * Round PA: whether (nearly) no case has a value of the first column before one of the second. What a car had charged when it was unplugged
 * follows from the fault that stopped it: "23% of the cases with energy_kwh under 10 have stop_reason “EVCommunicationError”" has it the wrong way round.
 */
export function givenNoSooner(traces: readonly Trace[], key: string, than: string): boolean {
  const every = Math.max(1, Math.ceil(traces.length / SAMPLED));
  let both = 0, sooner = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], first = (column: string) => events.findIndex(({ attributes }) => Boolean(attributes?.[column])), one = first(key), other = first(than);
    if (one < 0 || other <= 0) continue;
    both++;
    if (one < other) sooner++;
  }
  return both >= FEWEST && sooner <= (1 - NEARLY) * both;
}
/** Of a column of the events, whether its values come with the step: a reason for refusing with the refusal. */
export const givenWith = (traces: readonly Trace[], key: string, step: number): boolean => givenOf(traces, key).with(step);

/**
 * Round LM-C296: whether most cases that have one got it after their first row. An animal has an "Outcome Subtype" once it leaves: "since November cases with
 * Outcome Subtype “Foster” make up 8% of all, 16% before" was that many of those that came since are still there.
 */
export const cameLater = (traces: readonly Trace[], { level, key }: Pick<AttributeBreakdown, "level" | "key">): boolean => level !== "case" && givenOf(traces, key).after !== null;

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
