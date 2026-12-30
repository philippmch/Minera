// Round LM-C313: what stands out in an object-centric log, in words, as it opens. It opened on a graph of all its objects at
// once, and what a regular log says of itself at the top (where its cases wait, whose take longer, what changed) was only
// there for whoever opened one kind of object as a log, one after the other.
//
// Each kind of object is asked for as the log it opens as (ocel-object-type-log.ts), and told of by the same findings.
// What no such log can say by itself comes first: what waits for what where objects come together, and which objects
// never meet one they should.
import { breakdownFilters, requestCaseIds } from "./attribute-breakdown";
import type { FilterOptions } from "./api";
import { casesWithIds, type FoundCases } from "./finding-cases";
import { inShort, inShortParts } from "./report";
import { reportFindingSlices } from "./report-findings";
import { longDuration } from "./timing-overview";
import { shareText } from "./share-words";
import { wholly } from "./slices";
import type { DurationStats, MineraExport, Trace, TraceEvent } from "./types";

export type OcelLine = readonly (string | { b: string })[];
/** Round LM-C314: the objects a line is about, by the filters that keep them where their type is open as a log. */
export interface OcelCases { type: string; count: number; words: string; filters: FilterOptions }
/** The view of a type's own log that has a line's figures, and the heading they stand under. */
export interface OcelPlace { view: string; part?: string }
export interface OcelBetween { text: OcelLine; cases?: OcelCases }
/** What is said of the objects of one type; `usual` lines say how they mostly go. */
export interface OcelTypeLine { text: OcelLine; usual: boolean; at?: OcelPlace; cases?: OcelCases }
/** `took`: how long one typically takes from its first step to its last, in seconds. */
export interface OcelTypeLines { type: string; objects: number; took: number; lines: OcelTypeLine[]; more: number }
export interface OcelInShort { between: OcelBetween[]; types: OcelTypeLines[] }
/** One type's objects as the log they open as. */
export interface FlatLog { type: string; names: string[]; traces: Trace[] }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescaped = (text: string): string => text.includes("&") ? text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, ten, name) => hex ? String.fromCodePoint(parseInt(hex, 16)) : ten ? String.fromCodePoint(Number(ten)) : ENTITIES[name] ?? all) : text;
const TAG = /<(\/?)(trace|event|string|date|int|float|boolean|id)\b([^<>]*)>/g, KEY = /\bkey="([^"]*)"/, VALUE = /\bvalue="([^"]*)"/;

/** The cases of an XES text as the backend writes a flattened log: attributes one level deep. The ids of its events are kept beside them. */
export function readFlatLog(type: string, xes: string): FlatLog & { ids: string[][] } {
  const names: string[] = [], places = new Map<string, number>(), traces: Trace[] = [], ids: string[][] = [];
  let trace: Trace | null = null, event: TraceEvent | null = null, id = "";
  for (const [, closing, tag, inside] of xes.matchAll(TAG)) {
    if (tag === "trace") { if (!closing) { traces.push(trace = { case_id: "", attributes: {}, events: [] }); ids.push([]); } else trace = null; continue; }
    if (tag === "event") {
      if (!closing) event = { activity: -1, timestamp: "", attributes: {} };
      else if (event && trace) { if (event.activity >= 0 && event.timestamp) { trace.events.push(event); ids.at(-1)!.push(id); } event = null; id = ""; }
      continue;
    }
    if (closing || !trace) continue;
    const key = unescaped(KEY.exec(inside)?.[1] ?? ""), value = unescaped(VALUE.exec(inside)?.[1] ?? "");
    if (!event) { if (key === "concept:name") trace.case_id = value; else if (!key.startsWith("ocel:")) trace.attributes![key] = value; continue; }
    if (key === "concept:name") { let place = places.get(value); if (place === undefined) places.set(value, place = names.push(value) - 1); event.activity = place; }
    else if (key === "time:timestamp") event.timestamp = value;
    else if (key === "org:resource") event.resource = value;
    else if (key === "lifecycle:transition") event.lifecycle = value;
    else if (key === "ocel:eid") id = value;
    else if (!key.startsWith("ocel:")) event.attributes![key] = value;
  }
  const kept = traces.map((one, place) => ({ one, own: ids[place] })).filter(({ one }) => one.events.length);
  return { type, names, traces: kept.map(({ one }) => one), ids: kept.map(({ own }) => own) };
}

const medianOf = (values: readonly number[]): number => { const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1; return !sorted.length ? 0 : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };
const stats = (values: number[]): DurationStats => { const total = values.reduce((sum, value) => sum + value, 0); return { count: values.length, total, mean: values.length ? total / values.length : 0, median: medianOf(values), min: values.reduce((least, value) => Math.min(least, value), values[0] ?? 0), max: values.reduce((most, value) => Math.max(most, value), 0) }; };
const timesOf = (trace: Trace): number[] => trace.events.map(({ timestamp }) => Date.parse(timestamp));

/** What the backend counts of a log when it opens it, as far as the findings ask for it. */
export function countedLog({ type, names, traces }: FlatLog): MineraExport {
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0, rework_cases: 0 })), pairs = new Map<string, { source: number; target: number; waits: number[] }>(), paths = new Map<string, { activities: number[]; lasted: number[] }>(), people = new Map<string, number>(), lasted: number[] = [];
  let events = 0;
  for (const trace of traces) {
    const steps = trace.events.map(({ activity }) => activity), times = timesOf(trace), took = (times[times.length - 1] - times[0]) / 1000, path = steps.join(), seen = new Map<number, number>();
    events += steps.length; lasted.push(took);
    activities[steps[0]].start_count++; activities[steps[steps.length - 1]].end_count++;
    steps.forEach((step, index) => {
      activities[step].count++; seen.set(step, (seen.get(step) ?? 0) + 1);
      const who = trace.events[index].resource; if (who) people.set(who, (people.get(who) ?? 0) + 1);
      if (!index) return;
      const key = `${steps[index - 1]}>${step}`; let pair = pairs.get(key);
      if (!pair) pairs.set(key, pair = { source: steps[index - 1], target: step, waits: [] });
      pair.waits.push(Math.max(0, (times[index] - times[index - 1]) / 1000));
    });
    for (const [step, count] of seen) if (count > 1) activities[step].rework_cases++;
    const way = paths.get(path); if (way) way.lasted.push(took); else paths.set(path, { activities: steps, lasted: [took] });
  }
  return {
    dataset: type, trace_count: traces.length, event_count: events, activities,
    edges: [...pairs.values()].map(({ source, target, waits }) => ({ source, target, count: waits.length })),
    variants: [...paths.values()].map(({ activities: way, lasted: all }) => ({ activities: way, count: all.length, duration: stats(all) })).sort((a, b) => b.count - a.count),
    performance: { timed_traces: traces.length, case_duration: stats(lasted), edges: [...pairs.values()].map(({ source, target, waits }) => ({ source, target, stats: stats(waits) })) },
    resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })), handovers: [] },
  } as unknown as MineraExport;
}

/** Lines said of one type; a log opened by itself has room for more. */
const MOST_LINES = 3, MOST_USUAL = 1;
/** The filters go to the page, which knows nothing of this log's cases. */
const keptBy = (type: string, cases: FoundCases, traces: readonly Trace[]): OcelCases => ({ type, count: cases.count, words: cases.words, filters: breakdownFilters(null, cases.request(traces)).filters });

/** Orders a line about their items must speak of, and how many of one order there are for them to be told of by their orders. */
const ENOUGH_ORIGINS = 12, COME_TOGETHER = 1.3;
/**
 * Round LM-C314: the items of an order come by one event and go the same way at the same time: 24 of them are not 24 cases that show a
 * rule, but the three orders of one customer. Null where each object begins by an event of its own.
 */
export function originsOf(traces: readonly Trace[], ids: readonly (readonly string[])[]): ((cases: readonly string[]) => number) | null {
  const origin = new Map(traces.map(({ case_id }, place) => [case_id, ids[place][0]]));
  return traces.length < COME_TOGETHER * new Set(origin.values()).size ? null : (cases) => new Set(cases.map((id) => origin.get(id))).size;
}
const idsKept = (cases: FoundCases, traces: readonly Trace[]): readonly string[] => { const request = cases.request(traces); return request.row.picked?.ids ?? requestCaseIds(traces, request); };

const findingsOf = (log: FlatLog, data = countedLog(log)) => wholly(reportFindingSlices({ data, traces: log.traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
type Told = ReturnType<typeof inShort>["shown"][number];
/** What a line about a change is of: the names in it, or how it begins where it has none. */
const changeOf = ({ text }: Told): string => { const said = text.map((run) => typeof run === "string" ? run : run.b).join(""); return [...said.matchAll(/“[^”]*”/g)].map(([name]) => name).join() || said.split(" ", 2).join(" "); };
/**
 * Round LM-C314: a change over time is only told of the items if the log of one item an order has it too: one late lorry with forty items on
 * it made "since March the items take 3 days longer", forty times the same delay.
 */
function heldToOrigins(lines: readonly Told[], log: FlatLog & { ids?: readonly (readonly string[])[] }): Told[] {
  if (!lines.some(({ at }) => at?.kind === "news")) return [...lines];
  const seen = new Set<string>(), traces = log.traces.filter((_, place) => { const from = log.ids![place][0]; return !seen.has(from) && Boolean(seen.add(from)); });
  const changes = new Set(inShort(findingsOf({ type: log.type, names: log.names, traces })).shown.filter(({ at }) => at?.kind === "news").map(changeOf));
  return lines.filter((item) => item.at?.kind !== "news" || changes.has(changeOf(item)));
}

/** What a type's own log says first when it is opened. */
export function linesOfType(log: FlatLog & { ids?: readonly (readonly string[])[] }): OcelTypeLines {
  const data = countedLog(log), found = findingsOf(log, data);
  const origins = log.ids ? originsOf(log.traces, log.ids) : null, { shown: all, more } = inShort(found), shown = origins ? heldToOrigins(all.filter(({ cases }) => !cases || origins(idsKept(cases, log.traces)) >= Math.min(ENOUGH_ORIGINS, cases.count)), log) : all;
  const { usual, apart } = inShortParts(shown), told = apart.slice(0, MOST_LINES), rest = usual.slice(0, Math.max(MOST_USUAL, MOST_LINES - told.length));
  const line = ({ text, at, cases }: (typeof shown)[number], isUsual: boolean): OcelTypeLine => ({ text: text as OcelLine, usual: isUsual, ...(at && at.view !== "log" ? { at: { view: at.view, ...(at.part ? { part: at.part } : {}) } } : {}), ...(cases ? { cases: keptBy(log.type, cases, log.traces) } : {}) });
  return { type: log.type, objects: log.traces.length, took: data.performance!.case_duration!.median, lines: [...told.map((item) => line(item, false)), ...rest.map((item) => line(item, true))], more: more + shown.length - told.length - rest.length };
}

/** What one event is to the objects of a type: how many of them had a step before it, and when the first and the last of them had it. */
interface Meeting { count: number; ready: number; last: number }
interface MetEvent { step: string; time: number; types: Map<string, Meeting> }
const MOST_BETWEEN = 4;
/** Of the meetings, how many must have waited for it to be told, and how many there must be. */
const OFTEN = 0.25, ENOUGH = 20;
/** And how long, of the time an object typically takes from its first step to its last. */
const WORTH_TELLING = 0.05;
/** Objects without another they mostly have: from how many of a hundred on, up to how many. */
const LACK_LEAST = 0.02, LACK_MOST = 0.4, LACK_OBJECTS = 5;

/** Values a column has at most to be asked, and how much more often those with a value must lack it than the rest. */
const MOST_KINDS = 50, MORE_OFTEN = 3;
/** The value most of the objects lacking another type have, and few of the rest. */
function whichLack(asked: readonly { trace: Trace; lacks: boolean }[], other: string): { key: string; value: string; of: number; lacking: number } | null {
  const columns = new Map<string, Map<string, { of: number; lacking: number }>>(), lacking = asked.filter(({ lacks }) => lacks).length;
  for (const { trace, lacks } of asked) for (const [key, value] of Object.entries(trace.attributes ?? {})) {
    if (typeof value !== "string" || !/\p{L}/u.test(value) || key.includes(other)) continue;
    let values = columns.get(key); if (!values) columns.set(key, values = new Map());
    let one = values.get(value);
    if (!one) { if (values.size > MOST_KINDS) continue; values.set(value, one = { of: 0, lacking: 0 }); }
    one.of++; if (lacks) one.lacking++;
  }
  let best: { key: string; value: string; of: number; lacking: number } | null = null, most = MORE_OFTEN;
  for (const [key, values] of columns) if (values.size > 1 && values.size <= MOST_KINDS) for (const [value, { of, lacking: here }] of values) {
    if (here < LACK_OBJECTS || 2 * here < lacking || of === asked.length) continue;
    // One more among the rest than there is: none of a few is no rule.
    const often = here / of / ((lacking - here + 1) / (asked.length - of + 1));
    if (often > most) { most = often; best = { key, value, of, lacking: here }; }
  }
  return best;
}

/** Several objects of a type in words: "purchase_order" are "purchase orders", "customers" and names in other letters stay as they are. */
export function severalOf(type: string): string {
  const name = type.replace(/_+/g, " ").trim();
  return !/[a-z]$/i.test(name) || /s$/i.test(name) || /(?:people|staff|personnel|equipment|data|material)$/i.test(name) ? name : /[^aeiou]y$/i.test(name) ? `${name.slice(0, -1)}ies` : /(?:x|ch|sh)$/i.test(name) ? `${name}es` : `${name}s`;
}

/** What only the objects together say. `aside`: the types there are few objects of, such as customers, that nothing waits for. */
export function linesBetween(logs: readonly (FlatLog & { ids: string[][] })[], aside: readonly string[] = []): OcelBetween[] {
  const own = logs.filter(({ type }) => !aside.includes(type)), events = new Map<string, MetEvent>(), typical = new Map<string, number>(), lines: (OcelBetween & { weight: number })[] = [];
  let end = -Infinity;
  for (const { type, names, traces, ids } of own) {
    const took: number[] = [];
    traces.forEach((trace, place) => {
      const times = timesOf(trace);
      took.push(times[times.length - 1] - times[0]); end = Math.max(end, times[times.length - 1]);
      trace.events.forEach(({ activity }, index) => {
        const id = ids[place][index]; if (index && ids[place][index - 1] === id) return;
        let met = events.get(id);
        if (!met) events.set(id, met = { step: names[activity], time: times[index], types: new Map() });
        let meeting = met.types.get(type);
        if (!meeting) met.types.set(type, meeting = { count: 0, ready: Infinity, last: -Infinity });
        // Where it has its first step it was not waiting anywhere.
        if (index) { meeting.count++; meeting.ready = Math.min(meeting.ready, times[index - 1]); meeting.last = Math.max(meeting.last, times[index - 1]); }
      });
    });
    typical.set(type, medianOf(took));
  }
  // Several of one kind: parcels wait for the last of their items.
  const several = new Map<string, { step: string; type: string; events: number; waits: number[]; objects: number }>(), beside = new Map<string, { step: string; first: string; last: string; all: number; waits: number[] }>();
  for (const { step, types } of events.values()) {
    for (const [type, { count, ready, last }] of types) {
      const key = `${step}\u0000${type}`; let entry = several.get(key);
      if (!entry) several.set(key, entry = { step, type, events: 0, waits: [], objects: 0 });
      entry.events++;
      if (count > 1) { entry.waits.push(last - ready); entry.objects += count; }
      for (const [other, there] of types) if (other !== type && count && there.count) {
        const pair = `${step}\u0000${type}\u0000${other}`; let found = beside.get(pair);
        if (!found) beside.set(pair, found = { step, first: type, last: other, all: 0, waits: [] });
        found.all++;
        if (last < there.last) found.waits.push(there.last - last);
      }
    }
  }
  const time = (ms: number) => longDuration(ms / 1000), held = new Set<string>();
  for (const { step, type, waits, objects } of several.values()) {
    const waited = waits.filter((wait) => wait > WORTH_TELLING * typical.get(type)!), often = waited.length / Math.max(1, waits.length);
    if (waits.length < ENOUGH || often < OFTEN) continue;
    held.add(`${step}\u0000${type}`);
    const usual = medianOf(waits), whole = usual > WORTH_TELLING * typical.get(type)!;
    lines.push({ weight: waited.length * medianOf(waited), text: [{ b: `“${step}” waits for the last of its ${severalOf(type)}` }, `: ${waits.length < several.get(`${step}\u0000${type}`)!.events ? "where there are several, " : ""}it brings ${Math.round(objects / waits.length * 10) / 10} of them together on average, and `,
      ...whole ? ["the first has typically waited ", { b: time(usual) }, " when the last is ready."] : [`in ${shareText(waited.length, waits.length)} of these the first has waited `, { b: `${time(medianOf(waited))} or so` }, " when the last is ready."]] });
  }
  // Of two kinds the one that is mostly there last.
  for (const { step, first, last, all, waits } of beside.values()) {
    const usual = medianOf(waits);
    if (waits.length < ENOUGH || waits.length < 0.8 * all || usual < WORTH_TELLING * typical.get(first)! || held.has(`${step}\u0000${last}`)) continue;
    lines.push({ weight: waits.length * usual / 2, text: [{ b: `At “${step}” the ${severalOf(first)} wait for the ${severalOf(last)}` }, `: in ${shareText(waits.length, all)} of the cases they are ready first, typically `, { b: time(usual) }, " earlier."] });
  }
  // Those that never meet one most of them do.
  for (const { type, traces, ids } of own) for (const { type: other } of own) {
    if (other === type) continue;
    const since: number[] = [], without: number[] = [];
    traces.forEach((trace, place) => {
      const begun = Date.parse(trace.events[0].timestamp), met = ids[place].findIndex((id) => events.get(id)!.types.has(other));
      if (met < 0) without.push(begun); else since.push(Date.parse(trace.events[met].timestamp) - begun);
    });
    if (since.length < ENOUGH || without.length < LACK_OBJECTS) continue;
    // One begun shortly before the log ends may yet meet it.
    const nearly = since.sort((a, b) => a - b)[Math.floor(0.95 * (since.length - 1))], old = (begun: number) => end - begun > nearly * 1.5, lacking = without.filter(old).length, asked = traces.flatMap((trace, place) => old(Date.parse(trace.events[0].timestamp)) ? [{ trace, lacks: !ids[place].some((id) => events.get(id)!.types.has(other)) }] : []), all = asked.length;
    if (lacking < LACK_OBJECTS || lacking < LACK_LEAST * all || lacking > LACK_MOST * all) continue;
    const why = whichLack(asked, other), cases = casesWithIds(asked.flatMap(({ trace, lacks }) => lacks ? [trace.case_id] : []), `cases with none of the ${severalOf(other)}`, traces.length);
    lines.push({ weight: Infinity, text: [{ b: `${shareText(lacking, all)} of the ${severalOf(type)} have none of the ${severalOf(other)}` }, ` (${lacking.toLocaleString("en-US")} of ${all.toLocaleString("en-US")}); the others mostly ${nearly < 1000 ? "have theirs from the start" : `get theirs within ${time(nearly)}`}.`,
      ...why ? [" Of those with ", { b: `${why.key} “${why.value}”` }, ` it is ${shareText(why.lacking, why.of)}, of the rest ${shareText(lacking - why.lacking, all - why.of)}.`] : []], ...(cases ? { cases: keptBy(type, cases, traces) } : {}) });
  }
  return lines.sort((a, b) => b.weight - a.weight).slice(0, MOST_BETWEEN).map(({ text, cases }) => ({ text, ...(cases ? { cases } : {}) }));
}
