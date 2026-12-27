// Round LM-C236: the phases of a process. A log of thirty steps says how long each of them takes, and not what its
// people ask first: how long is an order in checking, and how many stand there? The steps can be put into phases
// (intake, check, payment), by hand, from a column that names one for each step ("Department") or from the beginnings
// of their names ("A_", "O_"). A case is in a phase from its first step there until a step of another one, so the
// phases of a case add up to its time. Kept by the log's name, as targets and rules are.
import { useSyncExternalStore } from "react";
import type { SpanMeasure } from "./attribute-breakdown";
import { STOPPED } from "./case-target";
import type { TableSpec } from "./cross-table";
import { codedColumn } from "./event-codes";
import type { FlatCases } from "./flat-cases";
import { cellAt } from "./lean-cases";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import { middleOf } from "./timing-overview";
import type { MineraExport, Trace } from "./types";

export interface Phase { name: string; steps: readonly string[]; }
export const MOST_PHASES = 12;
/** Below this many steps the steps say it themselves. */
export const FEWEST_STEPS = 4;

/** Stored phases, without what cannot be read: each step is in one phase, no two phases have one name. */
export function readPhases(value: unknown): readonly Phase[] {
  const taken = new Set<string>(), names = new Set<string>();
  const phases = (Array.isArray(value) ? value as Partial<Phase>[] : []).flatMap((phase): Phase[] => {
    const name = typeof phase?.name === "string" ? phase.name.trim() : "";
    const steps = Array.isArray(phase?.steps) ? phase.steps.filter((step): step is string => typeof step === "string" && step !== "" && !taken.has(step)) : [];
    if (!name || names.has(name) || !steps.length) return [];
    names.add(name);
    for (const step of steps) taken.add(step);
    return [{ name, steps: [...new Set(steps)] }];
  }).slice(0, MOST_PHASES);
  return phases.length ? phases : NONE;
}

const KEY = "minera.phases", OTHER_LOGS = 20, NONE: readonly Phase[] = [];
interface Stored { log: string; phases: readonly Phase[]; }
let current: readonly Stored[] | undefined;
const listeners = new Set<() => void>();
function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const phases = readPhases(item?.phases); return typeof item?.log === "string" && phases.length ? [{ log: item.log, phases }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const phasesOf = (log: string): readonly Phase[] => snapshot().find((other) => other.log === log)?.phases ?? NONE;
export function setPhases(log: string, phases: readonly Phase[]): void {
  current = [...(phases.length ? [{ log, phases }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Round LM-C238: the last change of the phases, while they are as it left them: it can be taken back. */
let changed: { before: readonly Phase[]; after: string; renamed: ReadonlyMap<string, string> } | null = null;
export function notePhaseChange(before: readonly Phase[], after: readonly Phase[], renamed: ReadonlyMap<string, string>): void {
  const now = JSON.stringify(after);
  changed = now === JSON.stringify(before) ? null : { before, after: now, renamed: new Map([...renamed].map(([was, name]) => [name, was])) };
}
/** What takes the phases back to those before the last change (and their names); null where they have changed otherwise since. */
export const phaseChangeBack = (now: readonly Phase[]): { phases: readonly Phase[]; renamed: ReadonlyMap<string, string> } | null =>
  changed && changed.after === JSON.stringify(now) ? { phases: changed.before, renamed: changed.renamed } : null;

/** Forgets the phases read so far (tests start each case from storage). */
export function resetPhases(): void { current = undefined; }
/** The phases set on `log`, the same in every view. */
export function usePhases(log: string): readonly Phase[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot).find((other) => other.log === log)?.phases ?? NONE;
}

/** The phases with their steps by the names they have now (see followRules): a merge taken apart is in its phase with all it was made of. */
export function followPhases(phases: readonly Phase[], follow: (name: string) => readonly string[]): readonly Phase[] {
  const led = readPhases(phases.map(({ name, steps }) => ({ name, steps: steps.flatMap((step) => { const found = follow(step); return found.length ? found : [step]; }) })));
  return JSON.stringify(led) === JSON.stringify(phases) ? phases : led;
}

export const PHASE_FIGURE = "phase:";
/** The tables of one's own whose figure is the time in a phase, after the phases took other names. */
export function tablesWithPhases(tables: readonly TableSpec[], renamed: ReadonlyMap<string, string>): readonly TableSpec[] {
  const of = (show: string) => { const name = show.startsWith(PHASE_FIGURE) ? renamed.get(show.slice(PHASE_FIGURE.length)) : undefined; return name === undefined ? show : PHASE_FIGURE + name; };
  return tables.some(({ show, more }) => of(show) !== show || more?.some((figure) => of(figure.show) !== figure.show))
    ? tables.map((table) => ({ ...table, show: of(table.show), ...(table.more ? { more: table.more.map((figure) => ({ ...figure, show: of(figure.show) })) } : {}) })) : tables;
}

/** The steps in the order they usually come in: by how far into its case each is done first, on average. */
export function usualOrder({ names, offsets, steps }: FlatCases): string[] {
  const far = new Float64Array(names.length), cases = new Int32Array(names.length), last = new Int32Array(names.length).fill(-1);
  for (let index = 0; index + 1 < offsets.length; index++) {
    const from = offsets[index], length = offsets[index + 1] - from;
    for (let at = from; at < from + length; at++) {
      const step = steps[at];
      if (last[step] === index) continue;
      last[step] = index;
      cases[step]++;
      far[step] += length > 1 ? (at - from) / (length - 1) : 0;
    }
  }
  return [...names.keys()].filter((step) => cases[step] > 0).sort((a, b) => far[a] / cases[a] - far[b] / cases[b] || a - b).map((step) => names[step]);
}

const PHASE_NAME = /phase|stage|abschnitt|etapp|\bétape|\betape|\bfase|milestone|process ?step ?group|step ?group|section/i;
const NO_PHASE = /^(?:org:|lifecycle|time:|concept:name|start_timestamp|@@)|resource|user|\bid\b/i;
const READ_CASES = 4_000;

/** The phases a column of the log gives its steps, where it has one value for each of them; those named so first. */
export function columnPhases(traces: readonly Trace[], keys: readonly string[], order: readonly string[], names: readonly string[]): { key: string; phases: readonly Phase[] }[] {
  const found: { key: string; phases: readonly Phase[] }[] = [], sample = Math.min(traces.length, READ_CASES);
  for (const key of keys) {
    if (NO_PHASE.test(key) && !PHASE_NAME.test(key)) continue;
    const coded = codedColumn(traces, key), held = new Map<number, Map<string, number>>(), values = new Set<string>();
    let events = 0;
    for (let index = 0; index < sample && values.size <= MOST_PHASES; index++) {
      const { events: own } = traces[index];
      for (let at = 0; at < own.length; at++) {
        const step = own[at].activity, code = coded ? coded.codes[coded.starts[index] + at] : 0;
        const value = (coded ? code ? coded.texts[code - 1] : "" : cellAt(own[at], key) ?? "").trim();
        events++;
        if (!value) continue;
        values.add(value);
        let counts = held.get(step);
        if (!counts) held.set(step, counts = new Map());
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    if (values.size < 2 || values.size > MOST_PHASES || !events) continue;
    const of = new Map<string, string>();
    let sure = true;
    for (const [step, counts] of held) {
      const total = [...counts.values()].reduce((sum, value) => sum + value, 0), [value, most] = [...counts].sort((a, b) => b[1] - a[1])[0];
      if (most < 0.95 * total) { sure = false; break; }
      of.set(names[step], value);
    }
    const phases = sure ? inOrder(of, order) : NONE;
    // One value a step is the step once more.
    if (phases.length > 1 && phases.length <= 0.7 * of.size) found.push({ key, phases });
  }
  return found.sort((a, b) => Number(PHASE_NAME.test(b.key)) - Number(PHASE_NAME.test(a.key)) || a.phases.length - b.phases.length);
}

const BEGINNING = /^([\p{L}\p{N}]{1,20}(?: [\p{L}\p{N}]{1,20})?)(?:_| ?[:/|>–] ?| - )(?=\S)/u;
/** The phases the steps' names begin with ("A_SUBMITTED", "Billing: send invoice"), or none. */
export function namePhases(order: readonly string[]): readonly Phase[] {
  const of = new Map(order.flatMap((step) => { const start = BEGINNING.exec(step)?.[1]; return start ? [[step, start] as const] : []; }));
  const phases = inOrder(of, order);
  return of.size >= 0.8 * order.length && phases.length > 1 && phases.length <= Math.min(MOST_PHASES, order.length / 2) ? phases : NONE;
}

function inOrder(of: ReadonlyMap<string, string>, order: readonly string[]): readonly Phase[] {
  const phases = new Map<string, string[]>();
  for (const step of order) { const phase = of.get(step); if (phase === undefined) continue; const steps = phases.get(phase); if (steps) steps.push(step); else phases.set(phase, [step]); }
  return [...phases].map(([name, steps]) => ({ name, steps }));
}

/** How long cases are in a phase, all their times there together. */
export interface PhaseStay {
  name: string;
  /** Cases that come to it, and those whose time there is over. */
  cases: number;
  over: number;
  median: number;
  mean: number;
  max: number;
  total: number;
  /** Of the time of all cases in any phase. */
  share: number;
  /** The cases that came back to it from another phase, and from which one most of them. */
  again: readonly number[];
  from: string | null;
  /** The unfinished cases in it when the log ends, those there longest first, and typically how long. */
  standing: readonly number[];
  since: number;
}

/** Phases one after the other, as cases came to them. */
export interface PhaseWay { phases: readonly number[]; cases: number }

export interface PhaseStays {
  rows: PhaseStay[];
  /** By phase, how long each case was in it: NaN where it never was or still is. */
  values: Float64Array[];
  /** Round LM-C237: how long an unfinished case has been in the phase it is in, NaN for the others. */
  open: Float64Array;
  /** The phase each case was in last, -1 for none. */
  last: Int8Array;
  /** Round LM-C237: the ways through the phases, the most common first, and by case which of them it took (-1 for none). */
  ways: PhaseWay[];
  wayOf: Int32Array;
  /** Seconds of all cases before their first step of any phase. */
  before: number;
  /** Cases with no step of any phase. */
  none: number;
}

const staysOf = sharedSlices<PhaseStays>();
/** `running` as runningCaseSlices tells it, `end` when the log ends. */
export const phaseStaySlices = (table: FlatCases, running: Uint8Array, end: number, phases: readonly Phase[], measure: SpanMeasure): Slices<PhaseStays> =>
  staysOf(table, [running, end, JSON.stringify(phases), measure], () => findStays(table, running, end, phases, measure));

function* findStays(table: FlatCases, running: Uint8Array, end: number, phases: readonly Phase[], measure: SpanMeasure): Slices<PhaseStays> {
  const { names, offsets, steps, starts, ends } = table, size = table.ids.length, many = phases.length;
  const place = new Map(phases.flatMap(({ steps: own }, phase) => own.map((step) => [step, phase] as const))), phaseOf = Int8Array.from(names, (name) => place.get(name) ?? -1);
  const values = phases.map(() => new Float64Array(size).fill(NaN)), open = new Float64Array(size).fill(NaN), last = new Int8Array(size).fill(-1), entered = new Float64Array(size).fill(NaN);
  const cases = new Int32Array(many), totals = new Float64Array(many), again: number[][] = phases.map(() => []), from = phases.map(() => new Int32Array(many)), standing: number[][] = phases.map(() => []);
  const wayOf = new Int32Array(size).fill(-1), ways: { phases: number[]; cases: number }[] = [], wayAt = new Map<string, number>();
  const took = new Float64Array(many), been = new Uint8Array(many), back = new Uint8Array(many);
  let before = 0, none = 0, stopped = 0;
  for (const state of running) if (state === STOPPED) stopped++;
  yield* inChunks(size, (lower, upper) => {
    for (let index = lower; index < upper; index++) {
      took.fill(0); been.fill(0); back.fill(0);
      let now = -1, since = NaN, first = NaN, until = NaN, way = "";
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const done = ends[at], begun = starts && starts[at] <= done ? starts[at] : done;
        if (Number.isNaN(done)) continue;
        if (Number.isNaN(first)) first = begun;
        const phase = phaseOf[steps[at]];
        if (phase >= 0 && phase !== now) {
          // Steps that overlap: the phase before lasts until this one begins, and not less than nothing.
          const turn = Math.max(begun, Number.isNaN(since) ? first : since);
          if (now >= 0) took[now] += turn > since ? measure(since, turn) : 0;
          else if (turn > first) before += measure(first, turn);
          if (been[phase]) { if (!back[phase]) { back[phase] = 1; again[phase].push(index); from[phase][now]++; } } else { been[phase] = 1; cases[phase]++; }
          now = phase;
          since = turn;
          way += String.fromCharCode(65 + phase);
        }
        if (!(until >= done)) until = done;
      }
      if (now < 0) { none++; continue; }
      let place = wayAt.get(way);
      if (place === undefined) { wayAt.set(way, place = ways.length); ways.push({ phases: Array.from(way, (letter) => letter.charCodeAt(0) - 65), cases: 0 }); }
      ways[place].cases++;
      wayOf[index] = place;
      if (until > since) took[now] += measure(since, until);
      last[index] = now;
      entered[index] = since;
      const unfinished = running[index] !== 0;
      if (unfinished && !(running[index] === STOPPED && 2 * stopped > size)) standing[now].push(index);
      for (let phase = 0; phase < many; phase++) if (been[phase]) {
        totals[phase] += took[phase];
        if (unfinished && phase === now) open[index] = took[phase]; else values[phase][index] = took[phase];
      }
    }
  });
  const all = totals.reduce((sum, value) => sum + value, 0), rows: PhaseStay[] = [];
  for (let phase = 0; phase < many; phase++) {
    yield;
    const known = values[phase].filter((value) => !Number.isNaN(value)).sort(), stood = (index: number) => end > entered[index] ? measure(entered[index], end) : 0;
    const waiting = standing[phase].map((index) => [index, stood(index)] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const origin = from[phase].reduce((most, count, other) => count > (most < 0 ? 0 : from[phase][most]) ? other : most, -1);
    rows.push({ name: phases[phase].name, cases: cases[phase], over: known.length, median: known.length ? middleOf(known) : NaN, mean: known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : NaN, max: known.at(-1) ?? NaN,
      total: totals[phase], share: all > 0 ? totals[phase] / all : 0, again: again[phase], from: origin < 0 ? null : phases[origin].name,
      standing: waiting.map(([index]) => index), since: waiting.length ? middleOf(Float64Array.from(waiting, ([, seconds]) => seconds).sort()) : NaN });
  }
  const ranked = [...ways.keys()].sort((a, b) => ways[b].cases - ways[a].cases || a - b), rankOf = new Int32Array(ways.length);
  ranked.forEach((place, rank) => { rankOf[place] = rank; });
  for (let index = 0; index < size; index++) if (wayOf[index] >= 0) wayOf[index] = rankOf[wayOf[index]];
  return { rows, values, open, last, before, none, ways: ranked.map((place) => ways[place]), wayOf };
}

/** Moves from one phase to the next: how often, and in how many cases. `from` null is the start of the cases, `to` null their end. */
export function phaseMoves({ ways }: Pick<PhaseStays, "ways">, from: number | null, to: number | null): { times: number; cases: number } {
  let times = 0, cases = 0;
  for (const way of ways) { const made = movesIn(way, from, to); times += made * way.cases; if (made) cases += way.cases; }
  return { times, cases };
}
const movesIn = ({ phases }: PhaseWay, from: number | null, to: number | null): number =>
  from === null ? Number(phases[0] === to) : to === null ? Number(phases.at(-1) === from) : phases.reduce((made, phase, at) => made + Number(at > 0 && phase === to && phases[at - 1] === from), 0);

/** The cases, by their place in the log, whose way `fits`. */
export function casesOfWays({ ways, wayOf }: Pick<PhaseStays, "ways" | "wayOf">, fits: (way: PhaseWay, at: number) => boolean): number[] {
  const wanted = ways.map(fits), found: number[] = [];
  wayOf.forEach((way, index) => { if (way >= 0 && wanted[way]) found.push(index); });
  return found;
}
export const casesMoving = (stays: Pick<PhaseStays, "ways" | "wayOf">, from: number | null, to: number | null): number[] => casesOfWays(stays, (way) => movesIn(way, from, to) > 0);

/** What the map says in the box of each: "1,986 cases · 4.2 days", typically. */
export const phaseFigures = ({ rows }: Pick<PhaseStays, "rows">, duration: (seconds: number) => string): string[] =>
  rows.map(({ cases, over, median }) => cases ? `${cases.toLocaleString("en-US")} case${cases === 1 ? "" : "s"}${over ? ` · ${duration(median)}` : ""}` : "no case");

/** The phases as a map draws steps: `figures` stand below their names. */
export function phaseGraph({ rows, ways }: PhaseStays, figures: readonly string[]): MineraExport {
  const visits = rows.map(() => 0), starts = rows.map(() => 0), ends = rows.map(() => 0), moves = new Map<number, number>();
  for (const { phases, cases } of ways) {
    starts[phases[0]] += cases; ends[phases.at(-1)!] += cases;
    phases.forEach((phase, at) => { visits[phase] += cases; if (at > 0) { const key = phases[at - 1] * rows.length + phase; moves.set(key, (moves.get(key) ?? 0) + cases); } });
  }
  return {
    trace_count: ways.reduce((sum, { cases }) => sum + cases, 0), event_count: visits.reduce((sum, count) => sum + count, 0),
    activities: rows.map(({ name }, phase) => ({ name, count: visits[phase], start_count: starts[phase], end_count: ends[phase], figure: figures[phase] })),
    edges: [...moves].map(([key, count]) => ({ source: Math.floor(key / rows.length), target: key % rows.length, count })),
    variants: ways.map(({ phases, cases }) => ({ activities: [...phases], count: cases })),
  } as unknown as MineraExport;
}

/** Steps of the log no phase holds. */
export const stepsOutside = (names: readonly string[], phases: readonly Phase[]): string[] => { const held = new Set(phases.flatMap(({ steps }) => steps)); return names.filter((name) => !held.has(name)); };

/** The phases as sheets: a row each, and a row for each case with its time in each of them. */
export function phaseSheets({ rows, values, last }: PhaseStays, ids: readonly string[], phases: readonly Phase[], working: boolean): SheetTable[] {
  const unit = working ? "working hours" : "hours", cell = (seconds: number) => Number.isNaN(seconds) ? null : hours(seconds);
  return [{
    name: "Phases",
    columns: [{ header: "Phase" }, { header: "Steps" }, { header: "Cases", kind: "count" }, { header: `Median (${unit})`, kind: "hours" }, { header: `Mean (${unit})`, kind: "hours" }, { header: `Longest (${unit})`, kind: "hours" }, { header: "Share of all time", kind: "percent" },
      { header: "Cases that came back", kind: "count" }, { header: "Unfinished cases in it", kind: "count" }, { header: `Their median there (${unit})`, kind: "hours" }],
    rows: rows.map((row, at) => [row.name, phases[at].steps.join(", "), row.cases, cell(row.median), cell(row.mean), cell(row.max), row.share, row.again.length, row.standing.length, cell(row.since)]),
  }, {
    name: "Phases by case",
    columns: [{ header: "Case" }, ...phases.map(({ name }) => ({ header: `${name} (${unit})`, kind: "hours" as const })), { header: "Last phase" }],
    rows: ids.map((id, index) => [id, ...values.map((own) => cell(own[index])), last[index] < 0 ? null : phases[last[index]].name]),
  }];
}
