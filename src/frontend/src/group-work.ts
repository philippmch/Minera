// Round LM-C50: work between teams or groups. A service desk log names who did a step (Agent) and the group it
// sat with (Assignment Group); a purchase log the department. The Resources view counted people and the handovers
// between them only, so "how often does a ticket go from the Service Desk to Network, how long does it wait there,
// and how many bounce back" could not be read. Each event's group is read from a column of the log; a case hands
// work from group A to group B where an event of A is directly followed by one of B (an event without a group breaks
// the chain, as an event without a resource does for people).

import { cellAt, leanLog } from "./lean-cases";
import { leastGap } from "./least-gap";
import type { MineraExport, Trace } from "./types";
import { parseInstant } from "./log-clock";
import { caseSpan, comparable, compareMedians, logStartSource, longerByChance } from "./attribute-breakdown";
import { inChunks, wholly, type Slices } from "./slices";
import { ascending } from "./sorted";

/** Names of columns that hold a team or group ("Assignment Group", "Team", "org:group", "Abteilung"). */
const GROUP_WORDS = /group|team|department|\bdept\b|division|\bunit\b|\brole\b|queue|\btier\b|abteilung|gruppe|bereich|referat|équipe|equipo/i;
/** More values than this are people or ids rather than groups. */
export const GROUP_MAX_VALUES = 60;

/** Round LM-C216: "ALS Unit: true" says what a unit is like, not which one it is. */
const YES_OR_NO = /^\s*(?:yes|no|true|false|y|n|ja|nein|oui|non|0|1)\s*$/iu;
const saysYesOrNo = (values: readonly { value: string }[] | undefined) => !!values?.length && values.every(({ value }) => YES_OR_NO.test(value));

/** A column that may hold each event's group: its key, how many values, and whether its name says so. */
export interface GroupColumn { key: string; values: number; named: boolean; }

/**
 * The event columns that may hold a group, read from the log's summary (no cases needed): 2 to 60 values, named like
 * a group first. A column the log keeps per case only (`case:` columns) holds one value a case, so no handovers.
 */
export function groupColumnCandidates(data: Pick<MineraExport, "event_attributes">): GroupColumn[] {
  return (data.event_attributes ?? [])
    .filter((stat) => stat.distinct_values >= 2 && stat.distinct_values <= GROUP_MAX_VALUES && stat.key !== "concept:name" && stat.key !== "org:resource" && stat.key !== "time:timestamp")
    .map((stat) => ({ key: stat.key, values: stat.distinct_values, named: GROUP_WORDS.test(stat.key) && !saysYesOrNo(stat.values) }))
    .sort((a, b) => Number(b.named) - Number(a.named));
}

/**
 * A group's work: its events, the cases it worked on, the people who did them, and (round LM-C51) the typical time a
 * case spent with it: each turn from the step that handed the work to it (or its own first step) to its last step, the
 * turns of a case added up, the median over the cases it worked on (seconds; null when no time reads).
 */
export interface GroupRow { name: string; events: number; cases: number; people: number; time: number | null; }

/**
 * Work going from one group to another: how often, in how many cases, and the typical time between the two events;
 * round LM-C51: the typical time of the cases with the handover (first step to last, seconds) and, when notably apart
 * and beyond chance, that of the cases without it ("do tickets that go to Network take longer").
 */
export interface GroupHandover { from: string; to: string; times: number; cases: number; wait: number | null; caseTime: number | null; othersTime: number | null; }

/** Round LM-C50: the cases that went back to a group they had handed on ("Service Desk → Network → Service Desk"). */
export interface GroupBounces {
  cases: number;
  /** The most common direct returns (A, then B, then A again), as the three groups, and in how many cases. */
  returns: { path: [string, string, string]; cases: number }[];
}

export interface GroupWork {
  key: string;
  groups: GroupRow[];
  handovers: GroupHandover[];
  /** Handovers between groups in all, and the cases with at least one. */
  total: number;
  casesHanded: number;
  /** Cases with at least one event carrying the column. */
  casesWithGroup: number;
  cases: number;
  bounces: GroupBounces;
}

const valueOf = (event: Trace["events"][number], key: string): string | null => {
  const value = cellAt(event, key);
  return value === null || value === undefined || value === "" ? null : value;
};

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = ascending(values), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
/** Round OY: the medians of many lists, with a pause between two: those of 1.4 million events held the page for a second. */
function* medians(lists: readonly (readonly number[])[]): Slices<(number | null)[]> {
  const found: (number | null)[] = [];
  for (const list of lists) { found.push(median(list)); yield; }
  return found;
}

/** Whether the column's value changes within at least one case (else it is a case's attribute: no handovers). */
export function changesWithinCases(traces: readonly Trace[], key: string): boolean {
  const lean = leanLog(traces);
  if (lean) return lean.changesWithin(key);
  for (const trace of traces) {
    let seen: string | null = null;
    for (const event of trace.events) {
      const value = valueOf(event, key);
      if (value === null) continue;
      if (seen !== null && value !== seen) return true;
      seen = value;
    }
  }
  return false;
}

/** The order of a case's groups as they took turns, a group's consecutive events once ("SD, Network, SD"). */
export function groupTurns(trace: Trace, key: string): string[] {
  const turns: string[] = [];
  for (const event of trace.events) {
    const value = valueOf(event, key);
    if (value !== null && turns[turns.length - 1] !== value) turns.push(value);
  }
  return turns;
}

/** Whether the case went back to a group it had handed on: a group's turn again after another group's. */
export function caseBounces(trace: Trace, key: string): boolean {
  const seen = new Set<string>();
  for (const turn of groupTurns(trace, key)) {
    if (seen.has(turn)) return true;
    seen.add(turn);
  }
  return false;
}

/** How many direct returns are listed. */
export const GROUP_RETURNS = 8;

/** Whether the case went from group `a` to `b` and straight back to `a`. */
export function caseReturns(trace: Trace, key: string, a: string, b: string): boolean {
  const turns = groupTurns(trace, key);
  for (let i = 2; i < turns.length; i++) if (turns[i - 2] === a && turns[i - 1] === b && turns[i] === a) return true;
  return false;
}

/** Whether work went directly from group `from` to group `to` in the case (an event without a group breaks the chain). */
export function caseHandsOver(trace: Trace, key: string, from: string, to: string): boolean {
  let before: string | null = null;
  for (const event of trace.events) {
    const value = valueOf(event, key);
    if (before === from && value === to) return true;
    before = value;
  }
  return false;
}

/** Whether a group did any of the case's events. */
export function caseHasGroup(trace: Trace, key: string, group: string): boolean {
  return trace.events.some((event) => valueOf(event, key) === group);
}

/** The groups, the handovers between them and the cases that went back to a group, read on the cases. */
export function groupWork(traces: readonly Trace[], key: string): GroupWork {
  return wholly(groupWorkSlices(traces, key));
}

/** Round MM: `groupWork` in slices, so a big log's Resources view stays usable while it is read. */
export function* groupWorkSlices(traces: readonly Trace[], key: string): Slices<GroupWork> {
  const groups = new Map<string, { events: number; cases: number; people: Set<string>; times: number[] }>();
  const handovers = new Map<string, { from: string; to: string; times: number; cases: number; waits: number[]; caseTimes: number[] }>();
  const source = logStartSource(traces), caseTimes: number[] = [], durations: (number | null)[] = [];
  const bounceTriples = new Map<string, { path: [string, string, string]; cases: number }>();
  let total = 0, casesHanded = 0, casesWithGroup = 0, bounced = 0;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      const span = caseSpan(trace, source), caseTime = span ? (span.last - span.first) / 1000 : null;
      durations.push(caseTime);
      if (caseTime !== null) caseTimes.push(caseTime);
      const inCase = new Set<string>(), handedInCase = new Set<string>();
      // Round LM-C51: the time each group held the case, turn by turn.
      const held = new Map<string, number>();
      let turn: string | null = null, turnStart: number | null = null, turnEnd: number | null = null;
      const closeTurn = () => {
        if (turn !== null && turnStart !== null && turnEnd !== null && turnEnd >= turnStart) held.set(turn, (held.get(turn) ?? 0) + (turnEnd - turnStart) / 1000);
        turn = null;
      };
      let before: string | null = null, beforeTime: number | null = null;
      for (const event of trace.events) {
        const value = valueOf(event, key);
        const time = parseInstant(event.timestamp);
        if (value !== turn) {
          closeTurn();
          if (value !== null) { turn = value; turnStart = before !== null && beforeTime !== null ? beforeTime : time; turnEnd = time; }
        } else if (time !== null && (turnEnd === null || time > turnEnd)) turnEnd = time;
        if (value !== null) {
          let group = groups.get(value);
          if (!group) { group = { events: 0, cases: 0, people: new Set(), times: [] }; groups.set(value, group); }
          group.events++;
          if (event.resource) group.people.add(event.resource);
          if (!inCase.has(value)) { inCase.add(value); group.cases++; }
          if (before !== null && before !== value) {
            const id = `${before}\u0000${value}`;
            let handover = handovers.get(id);
            if (!handover) { handover = { from: before, to: value, times: 0, cases: 0, waits: [], caseTimes: [] }; handovers.set(id, handover); }
            handover.times++;
            total++;
            if (!handedInCase.has(id)) { handedInCase.add(id); handover.cases++; if (caseTime !== null) handover.caseTimes.push(caseTime); }
            if (time !== null && beforeTime !== null && time >= beforeTime) handover.waits.push((time - beforeTime) / 1000);
          }
        }
        before = value;
        beforeTime = time;
      }
      closeTurn();
      for (const [name, seconds] of held) groups.get(name)?.times.push(seconds);
      if (inCase.size) casesWithGroup++;
      if (handedInCase.size) casesHanded++;
      // A return: the first time a group takes a turn again, named by the group it left, the one between and itself.
      const turns = groupTurns(trace, key);
      const triples = new Set<string>();
      for (let i = 2; i < turns.length; i++) {
        if (turns[i] !== turns[i - 2]) continue;
        const id = `${turns[i - 2]}\u0000${turns[i - 1]}`;
        if (triples.has(id)) continue;
        triples.add(id);
        const entry = bounceTriples.get(id) ?? { path: [turns[i - 2], turns[i - 1], turns[i]] as [string, string, string], cases: 0 };
        entry.cases++;
        bounceTriples.set(id, entry);
      }
      if (caseBounces(trace, key)) bounced++;
    }
  });
  const byName = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const sortedTimes = ascending(caseTimes);
  // Round LM-C78: a handover's cases are not longer only because long cases are handed on more often (longerByChance).
  const asked = [...handovers].filter(([, { caseTimes: withIt }]) => comparable(caseTimes.length, withIt.length));
  const apart: { key: string; value: string; step: null; othersMedian: number }[] = [];
  for (const [value, { caseTimes: withIt }] of asked) {
    yield;
    const compared = compareMedians(sortedTimes, ascending(withIt), leastGap(traces), true, asked.length);
    if (compared) apart.push({ key, value, step: null, othersMedian: compared.othersMedian });
  }
  const chance = yield* longerByChance(traces, durations, apart, (events, at) => {
    const from = at > 0 ? valueOf(events[at - 1], key) : null, to = from === null ? null : valueOf(events[at], key);
    return to === null || from === to ? null : `${from}\u0000${to}`;
  }, asked.length);
  const othersTime = new Map(apart.filter((item) => !chance.has(item)).map((item) => [item.value, item.othersMedian]));
  const returns = [...bounceTriples.values()].sort((a, b) => b.cases - a.cases || byName(a.path.join("\u0000"), b.path.join("\u0000"))).slice(0, GROUP_RETURNS);
  const times = yield* medians([...groups.values()].map((group) => group.times)), waited = yield* medians([...handovers.values()].map(({ waits }) => waits)), taken = yield* medians([...handovers.values()].map((handover) => handover.caseTimes));
  return {
    key,
    groups: [...groups.entries()].map(([name, group], at) => ({ name, events: group.events, cases: group.cases, people: group.people.size, time: times[at] }))
      .sort((a, b) => b.events - a.events || byName(a.name, b.name)),
    handovers: [...handovers].map(([id, { from, to, times, cases }], at) => ({ from, to, times, cases, wait: waited[at], caseTime: taken[at], othersTime: othersTime.get(id) ?? null }))
      .sort((a, b) => b.times - a.times || byName(a.from, b.from) || byName(a.to, b.to)),
    total,
    casesHanded,
    casesWithGroup,
    cases: traces.length,
    bounces: { cases: bounced, returns },
  };
}
