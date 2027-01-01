// Round LM-C169: a log where one person has each case from start to end (an advisor's loans, a lawyer's matters, a sales
// team's deals). Resources asked such a log who hands work to whom: a network of people tied to themselves, "No handovers",
// and main steps that are the same for everyone. What such a page is opened for is how each one's cases end, whose go wrong
// and whose take long.
import { attributeBreakdownSlices, OWNER_KEY, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import type { ComparisonText } from "./compare";
import { longerCaseSlices, outcomeSlices, type FindingsAsked } from "./log-findings";
import { caseEndingSlices, runningIds } from "./open-cases";
import { furtherStep, comesWords, furtherValues, outcomeAmong, outcomeDeed, outcomeShares, whereWords } from "./outcomes";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import type { MineraExport, Trace } from "./types";
import { whereLongerWords } from "./where-longer";

export interface OwnerEnds { over: number; last: readonly { step: number; cases: number }[]; }
export interface OwnerCases {
  /** Of each owner's cases that are over, how many end with which step, the commonest first; null where all cases end the same way. */
  ends: ReadonlyMap<string, OwnerEnds> | null;
  /** Whose cases come to something else, or take longer, as the Event log tells it. */
  lines: ComparisonText[][];
}

const PASSED_ON = new WeakMap<readonly Trace[], number>();
/**
 * Round OP: the cases that more than one person worked on. A handover is counted between two steps in a row that both name
 * somebody. The calls a hotline transfers wait in a queue between two agents, which names nobody: 34,837 of them were
 * transferred, and each call "stayed with one person from start to end".
 */
export function passedOnCases(traces: readonly Trace[]): number {
  let cases = PASSED_ON.get(traces);
  if (cases !== undefined) return cases;
  cases = 0;
  for (const { events } of traces) {
    let first: string | undefined;
    for (const { resource } of events) {
      if (!resource || resource === first) continue;
      if (first !== undefined) { cases++; break; }
      first = resource;
    }
  }
  PASSED_ON.set(traces, cases);
  return cases;
}

export interface PassedOn { from: string; to: string; count: number; }
/**
 * Round OQ: who goes on with a case after whom, over steps that name nobody: the call an agent sends back to the queue and
 * another takes from it. The most frequent first.
 */
export function* passedOnSlices(traces: readonly Trace[]): Slices<PassedOn[]> {
  const pairs = new Map<string, Map<string, number>>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    let last: string | undefined;
    for (const { resource } of traces[index].events) {
      if (!resource) continue;
      if (last !== undefined && last !== resource) {
        let after = pairs.get(last);
        if (!after) pairs.set(last, after = new Map());
        after.set(resource, (after.get(resource) ?? 0) + 1);
      }
      last = resource;
    }
  } });
  return [...pairs].flatMap(([from, after]) => [...after].map(([to, count]) => ({ from, to, count }))).sort((a, b) => b.count - a.count || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
}

/** Whether each case stays with one of several people: work is passed on, but only ever to oneself. Where the cases are known, none of them has two people. */
export function oneOwnerLog(network: MineraExport["resources"] | null | undefined, traces: readonly Trace[] = []): boolean {
  return Boolean(network && network.resources?.length > 1 && network.handovers?.length > 0 && network.handovers.every(({ source, target }) => source === target)) && passedOnCases(traces) === 0;
}

/** One way to end for (nearly) all cases tells nobody apart. */
const SAME_END = 0.98;

/** How each owner's cases end, and how many each one has. */
export function* ownerEndSlices({ traces, activities, logSpan, measure }: Omit<FindingsAsked, "breakdowns">): Slices<{ ends: OwnerCases["ends"]; held: ReadonlyMap<string, number> }> {
  const endings = yield* caseEndingSlices(traces, activities, logSpan ?? null, measure), running = runningIds(endings), all = new Map<number, number>(), owners = new Map<string, Map<number, number>>(), held = new Map<string, number>();
  // Round LM-C212: whether the customer rates a courier's delivery is not how it ends ("customer_rated 51% · delivered 49%").
  const { asked = [], done = [] } = endings.asked ?? {}, asks = (step: number) => asked.includes(activities[step]);
  const lastOf = (events: Trace["events"]) => {
    let at = events.length - 1;
    while (at > 0 && asks(events[at].activity)) at--;
    return events[done.includes(activities[events[at].activity]) ? at : events.length - 1].activity;
  };
  let over = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const { case_id, events } = traces[index], owner = events.find(({ resource }) => resource)?.resource;
      if (!owner) continue;
      held.set(owner, (held.get(owner) ?? 0) + 1);
      if (running.has(case_id)) continue;
      const step = lastOf(events), own = owners.get(owner) ?? new Map<number, number>();
      owners.set(owner, own.set(step, (own.get(step) ?? 0) + 1));
      all.set(step, (all.get(step) ?? 0) + 1);
      over++;
    }
  });
  if (!over || Math.max(...all.values()) >= SAME_END * over) return { ends: null, held };
  return { held, ends: new Map([...owners].map(([owner, own]) => [owner, { over: [...own.values()].reduce((sum, cases) => sum + cases, 0), last: [...own].map(([step, cases]) => ({ step, cases })).sort((a, b) => b.cases - a.cases || a.step - b.step) }])) };
}

/** The owners as a column: "Case owner", or the log's own column that says the same ("Berater"), not one that names the same people for something else. */
const byOwner = ({ key, row }: { key: string; row: AttributeValueRow }, held: ReadonlyMap<string, number>) => key === OWNER_KEY || held.get(row.value) === row.cases;

export function* ownerCaseSlices(asked: Omit<FindingsAsked, "breakdowns">, duration: (seconds: number) => string): Slices<OwnerCases> {
  const { ends, held } = yield* ownerEndSlices(asked), breakdowns: AttributeBreakdown[] = yield* attributeBreakdownSlices(asked.traces, { measure: asked.measure });
  const all = { ...asked, breakdowns }, { activities } = asked;
  const outcomes = (yield* outcomeSlices(all)).filter((item) => byOwner(item, held)), longer = (yield* longerCaseSlices(all)).filter((item) => item.step === null && byOwner(item, held));
  return {
    ends,
    lines: [
      ...outcomes.map((item): ComparisonText[] => { const [share, others] = outcomeShares(item, true); return [`${share} of the cases of `, { b: item.row.value }, `${outcomeAmong(item, activities)} ${outcomeDeed(item, activities)}, ${others} of the others${furtherValues(item)}${furtherStep(item, activities)}${comesWords(item, activities, duration)}.${item.within || item.except ? ` ${whereWords(item)}` : ""}`]; }),
      ...longer.map((item): ComparisonText[] => ["The cases of ", { b: item.row.value }, `${item.reached ? " that get to the end" : ""} typically take ${duration(item.median)}, the others ${duration(item.othersMedian)}.${item.within ? ` ${whereLongerWords(item.within, duration)}.` : ""}`]),
    ],
  };
}

/** "Paid out 62% · Declined 21%". */
export function endsText(ends: OwnerEnds, activities: readonly string[], shown = 2, name = (text: string) => text): string {
  return ends.last.slice(0, shown).map(({ step, cases }) => `${name(activities[step] ?? "?")} ${shareText(cases, ends.over)}`).join(" · ");
}
