// Round LM-C51: what each person's work looks like, read on the cases. The Resources table counted each resource's
// events only, so "how many tickets did Kaya touch, how long do they take, and what does Kaya do" meant a Keep and a
// look at the KPIs for each person in turn. Each resource's cases, the typical time of those cases (first step to last,
// as the Event log and Timing measure a case), the steps the resource does most, and whether the cases they worked on
// typically take notably longer or shorter than the cases they did not work on.

import { leastGap } from "./least-gap";
import type { Trace } from "./types";
import { caseSpan, comparable, compareMedians, logStartSource, longerByChance } from "./attribute-breakdown";
import { helped, type HelpWanted } from "./finding-help";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import { ascending } from "./sorted";

/** How many of a resource's steps are named. */
export const RESOURCE_STEPS = 3;

export interface ResourceWork {
  name: string;
  /** Cases with at least one event the resource did. */
  cases: number;
  /** Typical (median) time of those cases, first step to last, in seconds; null when no case has a readable time. */
  caseTime: number | null;
  /** The steps the resource did most, with how many events each. */
  steps: { name: string; events: number }[];
  /**
   * Their cases' typical time against the other cases', when notably apart and beyond chance (see compareMedians), for
   * a resource on at most 80 % of the cases. Round LM-C78: and not only because long cases meet more people
   * (longerByChance).
   */
  versus: { median: number; othersMedian: number } | null;
}

function median(sorted: Float64Array): number | null {
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Each resource's cases, their typical time, the resource's main steps and how its cases compare, by name. */
export function resourceWork(traces: readonly Trace[], activityNames: readonly string[]): Map<string, ResourceWork> {
  return wholly(resourceWorkSlices(traces, activityNames));
}

/** Round MM: `resourceWork` in slices (560,000 events held the Resources view for over half a second). */
export function resourceWorkSlices(traces: readonly Trace[], activityNames: readonly string[], wanted?: HelpWanted): Slices<Map<string, ResourceWork>> {
  // Round NA: worked out once for the views that ask for it.
  return countResourcesOf(traces, [activityNames.join("\u0000")], () => { const own = () => countResources(traces, activityNames); return wanted ? helped("people", wanted, own) : own(); });
}
const countResourcesOf = sharedSlices<Map<string, ResourceWork>>();

function* countResources(traces: readonly Trace[], activityNames: readonly string[]): Slices<Map<string, ResourceWork>> {
  const source = logStartSource(traces);
  const all: number[] = [], durations: (number | null)[] = [];
  const people = new Map<string, { cases: number; times: number[]; steps: Map<number, number> }>();
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      const span = caseSpan(trace, source);
      const time = span ? (span.last - span.first) / 1000 : null;
      durations.push(time);
      if (time !== null) all.push(time);
      const seen = new Set<string>();
      for (const event of trace.events) {
        const name = event.resource;
        if (!name) continue;
        let person = people.get(name);
        if (!person) { person = { cases: 0, times: [], steps: new Map() }; people.set(name, person); }
        person.steps.set(event.activity, (person.steps.get(event.activity) ?? 0) + 1);
        if (seen.has(name)) continue;
        seen.add(name);
        person.cases++;
        if (time !== null) person.times.push(time);
      }
    }
  });
  yield;
  const sortedAll = ascending(all);
  const result = new Map<string, ResourceWork>();
  // Someone on nearly every case (the system that closes them) leaves only odd ones out: no comparison.
  const asked = [...people].filter(([, person]) => person.cases <= 0.8 * traces.length && comparable(all.length, person.times.length));
  const apart: { key: string; value: string; step: null; compared: NonNullable<ReturnType<typeof compareMedians>> }[] = [];
  for (const [value, person] of asked) {
    yield;
    const compared = compareMedians(sortedAll, ascending(person.times), leastGap(traces), true, asked.length);
    if (compared) apart.push({ key: "", value, step: null, compared });
  }
  const chance = yield* longerByChance(traces, durations, apart, (events, at) => events[at].resource, asked.length);
  const versus = new Map(apart.filter((item) => !chance.has(item)).map((item) => [item.value, item.compared]));
  for (const [name, person] of people) {
    yield;
    const times = ascending(person.times), compared = versus.get(name);
    result.set(name, {
      name,
      cases: person.cases,
      caseTime: median(times),
      steps: [...person.steps].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, RESOURCE_STEPS)
        .map(([activity, events]) => ({ name: activityNames[activity] ?? "?", events })),
      versus: compared ? { median: compared.median, othersMedian: compared.othersMedian } : null,
    });
  }
  return result;
}
