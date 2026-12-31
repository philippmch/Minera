// Round RK: whether the cases keep to the times a drawn process gives.
//
// "Innerhalb von 2 Arbeitstagen" is noted at a step, a clock on its edge says "24 hours" and leads to a reminder, a customer has
// "5 Tage" to answer or is asked again, a loan is paid out after "Widerrufsfrist 14 Tage". A check of the steps knows none of these
// and called the clock a step the log does not have. Here each is read (time-said.ts) and held against the times between the
// steps: what is done too late, what then should have followed and did not, and what comes before its time.
import { parseBusinessHours, workingSeconds } from "./business-hours";
import type { BpmnFile, BpmnNode } from "./bpmn-file";
import type { StepFigure } from "./bpmn-picture";
import { calendarSeconds } from "./calendar-seconds";
import type { RuleResult } from "./case-rules";
import { MET, MISSED, NOT_FOR, OPEN, RUNNING } from "./case-target";
import { clockOffset, clockWall, type LogClock } from "./log-clock";
import { modelFlow, notesOf } from "./model-flow";
import type { FlatCases } from "./flat-cases";
import type { LogCases } from "./over-time";
import type { OwnModel } from "./own-model";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { sameStep } from "./model-steps";
import { saidWords, timeFrom, timeOfValue, timeSaid, type TimeSaid } from "./time-said";
import { middleOf, workingDuration, type Measure } from "./timing-overview";
import type { Trace } from "./types";

/**
 * within: `by` is done within the time. timer: once it is over without `by`, the cases go on to `then`. pause: `by` does not come
 * before it is over.
 */
export type DeadlineKind = "within" | "timer" | "pause";
export interface Deadline {
  /** The step, event or arrow of the drawing it stands at. */
  id: string;
  kind: DeadlineKind;
  /** As it is written in the drawing, and the step it is written at; null for a clock by itself. */
  text: string;
  at: string | null;
  time: TimeSaid;
  /** The log's steps it is counted from (the last one done), and those it is counted to. */
  from: ReadonlySet<string>;
  by: ReadonlySet<string>;
  /** Of `timer`: the log's steps that follow once it is over; `leads`: what the drawing shows there, null for the end. */
  then: ReadonlySet<string>;
  leads: string | null;
  /** Nothing but `by` and `then` can follow: a case that waits still waits for one of them. */
  alone: boolean;
  /** Round RL: for the whole case: counted from its first step to the last that ends it. */
  whole?: true;
  /** Round RN: of `within`: the log's steps drawn farther ahead. A case that did none of `from` is counted from the last of these it did. */
  earlier?: ReadonlySet<string>;
  /** Round RO: steps that lead to another place the drawing has `by` at: "Closed after 5 days" is not for whom "User confirms" closed. */
  elsewhere?: ReadonlySet<string>;
  /** Round RO: only for the cases with this value ("P1: within 4 hours"); `column`: the log's column that has it, and how it is written there. */
  only?: { value: string; column?: string; shown?: string };
}
/** "15 minutes after arrival": the first step of the case. */
const ARRIVAL = /(?<!\p{L})(?:arrival|arriving|ankunft|eintreffen|beginning|(?:process|case) (?:start|begins?)|start of the (?:process|case)|prozessbeginn|arriv[ée]e|llegada)(?!\p{L})/iu;
const WHOLE = /(?<!\p{L})(?:insgesamt|gesamt\p{L}*|durchlaufzeit\p{L}*|bearbeitungszeit gesamt|overall|in total|total (?:time|duration|lead time)|end[- ]to[- ]end|lead time|throughput time|turnaround(?: time)?|cycle time|whole (?:process|case)|au total|d[ée]lai global|en total|doorlooptijd)(?!\p{L})/iu;
const USUAL = /(?<!\p{L})(?:average|avg|mean|typical(?:ly)?|usual(?:ly)?|durchschnitt\p{L}*|im schnitt|[üu]blich\p{L}*|typisch\p{L}*|ca|circa|about|etwa|moyenne|gemiddeld)(?!\p{L})|[øØ~≈]/iu;

/** What a case did about it. */
export interface DeadlineCase { index: number; /** How long it took (seconds, as the time is counted). */ took: number; /** late: done after the time (and nothing followed that should have); waits: not done yet, and the time is over; soon: before its time. */ how: "late" | "waits" | "soon"; /** The step it came to; null for one that waits. */ step: number | null; }
export interface DeadlineKept {
  deadline: Deadline;
  /** Cases it holds for: those that came to `by` or `then`, or wait past the time. */
  of: number;
  /** Cases past the time, whatever followed. */
  over: number;
  /** Of `timer`: cases in which `then` followed. */
  followed: number;
  broken: readonly DeadlineCase[];
  /** Round RN: cases counted from an earlier step, as they left out the one right before. */
  farther?: number;
  /** Round RO: whether it is for a case, where it is not for all. */
  holds?: (index: number) => boolean;
  /** How long it typically takes (seconds); NaN where nothing was counted. */
  typical: number;
}
/** How the log's times are counted: its clock, the days nobody works on, and the hours of a working day. */
export interface DeadlineClock { clock: LogClock; daysOff?: readonly string[]; hours: string; }

const quoted = (names: Iterable<string>) => { const all = [...names].map((name) => `“${name}”`); return all.length > 3 ? `${all.slice(0, 2).join(", ")} or ${all.length - 2} other steps` : all.length > 1 ? `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]}` : all[0] ?? ""; };

/** Every time the drawing gives between two steps of the log. */
export function drawnDeadlines(own: OwnModel, names: readonly string[]): Deadline[] {
  const file: BpmnFile | null = own.bpmn;
  if (!file) return [];
  const { before, comes, goes, earlier } = modelFlow(file, own.process, own.match, names), has = new Set(names), found: Deadline[] = [];
  const nodes = file.nodes.filter(({ process }) => process === own.process), byId = new Map(nodes.map((node) => [node.id, node])), flows = file.flows.filter(({ process }) => process === own.process);
  const inLog = (node: BpmnNode) => before(node.id) ? (own.match.get(node.name) ?? []).filter((name) => has.has(name)) : [];
  const out = (id: string) => flows.filter(({ from }) => from === id), without = (all: ReadonlySet<string>, less: ReadonlySet<string>) => new Set([...all].filter((name) => !less.has(name)));
  const waits = (node: BpmnNode) => node.sign === "timer" && node.kind !== "start" ? timeSaid(node.name) ?? (node.time ? timeSaid(node.time) : null) : null;
  /** What the drawing shows next, by its name. */
  const next = (id: string): string | null => { for (let at: string | undefined = out(id)[0]?.to, come = new Set<string>(); at !== undefined && !come.has(at); at = out(at)[0]?.to) { come.add(at); const node = byId.get(at); if (node?.name) return node.name; if (out(at).length > 1) return null; } return null; };
  const add = (own_: Omit<Deadline, "alone">) => {
    if (!own_.from.size || !own_.by.size) return;
    const may = new Set([...own_.by, ...own_.then]);
    // From each step it is counted from, only these come next: else a case may have gone elsewhere.
    const alone = nodes.every((node) => !inLog(node).some((name) => own_.from.has(name)) || [...goes(node.id).steps].every((name) => may.has(name)) && !goes(node.id).ends);
    const ahead = own_.kind === "within" && !own_.whole ? without(without(earlier(own_.id), own_.from), may) : null;
    const twin = own_.whole || !byId.has(own_.id) ? [] : nodes.filter((node) => node.id !== own_.id && inLog(node).some((name) => own_.by.has(name))), elsewhere = without(without(new Set(twin.flatMap(({ id }) => [...comes(id).steps])), own_.from), may);
    found.push({ ...own_, alone, ...(ahead?.size ? { earlier: ahead } : {}), ...(elsewhere.size ? { elsewhere } : {}) });
  };
  for (const node of nodes) {
    const time = waits(node);
    if (!time) continue;
    // A timer the log has as a step is one of its steps.
    const text = node.name || saidWords(time), known = new Set(inLog(node));
    if (node.kind === "boundary" && node.on !== null) {
      const on = byId.get(node.on);
      if (!on) continue;
      const step = new Set(inLog(on)), by = step.size ? step : goes(on.id).steps, then = without(known.size ? known : goes(node.id).steps, by);
      add({ id: node.id, kind: "timer", text, at: on.name || null, time, from: comes(on.id).steps, by, then, leads: known.size ? node.name : next(node.id) });
      continue;
    }
    const gate = flows.find(({ from, to }) => to === node.id && byId.get(from)?.kind === "events")?.from;
    if (gate !== undefined) {
      const by = new Set(out(gate).flatMap(({ to }) => { const other = byId.get(to); if (!other || to === node.id || waits(other)) return []; const step = inLog(other); return step.length ? step : [...goes(to).steps]; })), then = without(known.size ? known : goes(node.id).steps, by);
      add({ id: node.id, kind: "timer", text, at: null, time, from: comes(gate).steps, by, then, leads: known.size ? node.name : next(node.id) });
    } else add({ id: node.id, kind: "pause", text, at: null, time, from: comes(node.id).steps, by: known.size ? known : goes(node.id).steps, then: new Set(), leads: null });
  }
  const notes = notesOf(file, own.process);
  // Round RL: a time for the whole case, from its first step to its last, wherever it is written.
  const whole = (text: string) => WHOLE.test(text) && !USUAL.test(text) ? timeSaid(text) : null, tied = new Set([...notes].flatMap(([id, texts]) => byId.has(id) ? texts : [])), linked = new Set([...notes.values()].flat());
  for (const text of new Set(file.notes.filter(({ text: said }) => tied.has(said) || !linked.has(said)).map(({ text: said }) => said).concat(file.pools.filter(({ process }) => process === own.process).map(({ name }) => name)))) {
    const time = whole(text);
    if (!time || time.side === "after") continue;
    const starts = nodes.filter(({ kind, within, byEvent }) => kind === "start" && within === null && !byEvent), from = new Set(starts.flatMap((node) => { const step = inLog(node); return step.length ? step : [...goes(node.id).steps]; }));
    const by = without(new Set(nodes.filter(({ kind, within }) => kind === "end" && within === null).flatMap((node) => { const step = inLog(node); return step.length ? step : [...comes(node.id).steps]; })), from);
    // The first step begins the case once: done again it does not begin it anew.
    add({ id: `whole ${text}`, kind: "within", text, at: null, time, from, by, then: new Set(), leads: null, whole: true });
  }
  /** Round RO: "within 10 days of the repair": from that step, however many others stand between. */
  const since = (text: string, id: string): ReadonlySet<string> | null => {
    const said = timeFrom(text)?.from;
    if (!said) return null;
    const near = comes(id).steps, ahead = new Set([...earlier(id), ...near]), best = nodes.flatMap((node) => { const steps = inLog(node).filter((name) => ahead.has(name)); return steps.length ? [{ steps, like: Math.max(sameStep(said, node.name), ...steps.map((name) => sameStep(said, name))) }] : []; }).sort((a, b) => b.like - a.like || Number(b.steps.some((name) => near.has(name))) - Number(a.steps.some((name) => near.has(name))))[0];
    if (best && best.like >= 0.5) return new Set(best.steps);
    if (!ARRIVAL.test(said)) return null;
    const first = nodes.filter(({ kind, within, byEvent }) => kind === "start" && within === null && !byEvent).flatMap((node) => { const step = inLog(node); return step.length ? step : [...goes(node.id).steps]; });
    return first.length && first.every((name) => ahead.has(name)) ? new Set(first) : null;
  };
  /** A remark that gives a time has a word for it, or holds nothing else. */
  const limits = (texts: readonly string[]) => { for (const text of texts) { const time = whole(text) ? null : timeSaid(text); if (time && (time.side !== null || time.only)) return { text, time }; } return null; };
  for (const node of nodes) {
    if (node.sign === "timer" && timeSaid(node.name)) continue;
    const step = inLog(node), named = timeSaid(node.name), texts = notes.get(node.id) ?? [], valued = texts.flatMap((text) => { const own_ = timeOfValue(text); return own_ ? [{ text, ...own_ }] : []; });
    // "P1: within 4 hours" and "P2: within 1 day" at one step: each for its own cases.
    if (step.length && valued.length > 1) for (const { text, value, time } of valued) add({ id: `${node.id} ${value}`, kind: time.side === "after" ? "pause" : "within", text, time, at: node.name, from: since(text.slice(text.indexOf(":") + 1), node.id) ?? comes(node.id).steps, by: new Set(step), then: new Set(), leads: null, only: { value } });
    const said = limits(valued.length > 1 ? texts.filter((text) => !valued.some((one) => one.text === text)) : texts) ?? (named?.side === "within" ? { text: node.name, time: named } : null);
    if (said && step.length) add({ id: node.id, kind: said.time.side === "after" ? "pause" : "within", ...said, at: node.name, from: since(said.text, node.id) ?? comes(node.id).steps, by: new Set(step), then: new Set(), leads: null });
  }
  for (const { id, from, to, name } of flows) {
    // At a choice a time says which way is gone.
    const source = byId.get(from), target = byId.get(to), said = source && target && out(from).length === 1 ? limits([name, ...notes.get(id) ?? []]) : null;
    if (!said) continue;
    const first = inLog(source!), last = inLog(target!);
    add({ id, kind: said.time.side === "after" ? "pause" : "within", ...said, at: null, from: first.length ? new Set(first) : comes(from).steps, by: last.length ? new Set(last) : goes(to).steps, then: new Set(), leads: null });
  }
  return found;
}

const DAY = 86_400_000, SECONDS = { second: 1, minute: 60, hour: 3600, day: 86_400, week: 604_800, month: 0, year: 0 };
interface Reading { /** How long it is, as it is counted. */ took: Measure; late: (from: number, to: number) => boolean; soon: (from: number, to: number) => boolean; words: (seconds: number, long: (seconds: number) => string) => string; }
/** The hours of a working day, for a time given in working hours. */
const dayHours = (slots: readonly (readonly [number, number])[]) => slots.length ? slots.reduce((sum, [from, to]) => sum + to - from, 0) / 3600 / new Set(slots.map(([from]) => Math.floor(from / 86_400))).size : 8;

function readingOf({ amount, unit, working, same }: TimeSaid, { clock, daysOff = [], hours }: DeadlineClock): Reading {
  const day = (time: number) => Math.floor(clockWall(clock, time).getTime() / DAY);
  if (same) return { took: calendarSeconds, late: (from, to) => day(to) > day(from), soon: () => false, words: (seconds, long) => long(seconds) };
  if (working && unit !== "month" && unit !== "year") {
    // Working days are weekdays from midnight to midnight: what comes in on Monday at 16:00 has two of them until Wednesday at 16:00. A working week has five.
    const small = SECONDS[unit] < SECONDS.day, parsed = parseBusinessHours(small ? hours : "Mon-Fri 00:00-24:00"), slots = "error" in parsed ? [] : parsed.slots, took = workingSeconds(slots, (time) => clockOffset(clock, time), daysOff), most = amount * (unit === "week" ? 5 * 86_400 : SECONDS[unit]), long = small ? dayHours(slots) : 24;
    return { took, late: (from, to) => took(from, to) > most, soon: (from, to) => took(from, to) < most - (small ? 60 : 43_200), words: (seconds) => !small && seconds >= 8640 ? `${(Math.round(seconds / 8640) / 10).toLocaleString("en-US")} working day${Math.round(seconds / 8640) === 10 ? "" : "s"}` : small ? workingDuration(seconds, long) : "under a working day" };
  }
  const words: Reading["words"] = (seconds, long) => long(seconds);
  if (unit === "month" || unit === "year") {
    const months = Math.round(amount * (unit === "year" ? 12 : 1)), due = (from: number) => { const wall = clockWall(clock, from), last = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + months + 1, 0)).getUTCDate(); return from + Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + months, Math.min(last, wall.getUTCDate())) - Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()); };
    return { took: calendarSeconds, late: (from, to) => to > due(from), soon: (from, to) => day(to) < day(due(from)), words };
  }
  const most = amount * SECONDS[unit];
  // "After 5 days" is on the fifth day, at whatever hour.
  return { took: calendarSeconds, late: (from, to) => to - from > most * 1000, soon: SECONDS[unit] >= SECONDS.day ? (from, to) => (day(to) - day(from)) * 86_400 < most : (from, to) => to - from < most * 1000 - 60_000 * Math.min(1, most / 600), words };
}

const plain = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");
/** Round RO: the column whose values the times at one step are for: "P1" there is "P1" or "P1 - critical" in the log, "triage level 1" its "1". */
export function valueColumn(values: readonly string[], columns: FlatCases["columns"]): { /** Its key among the columns. */ id: string; label: string; at: Map<string, number>; values: readonly string[]; of: ArrayLike<number> } | null {
  let best: { id: string; label: string; at: Map<string, number>; values: readonly string[]; of: ArrayLike<number>; named: number } | null = null;
  for (const [id, { label, values: all, of }] of columns ?? []) {
    const has = all.map(plain), at = new Map<string, number>();
    let named = 0;
    for (const value of values) {
      const own = plain(value), parts = own.split(" "), front = parts.length > 1 && plain(label).includes(parts.slice(1).join(" ")) && !plain(label).includes(parts.slice(0, -1).join(" ")), last = front ? parts[0] : parts.at(-1)!, before = (front ? parts.slice(1) : parts.slice(0, -1)).join(" "), speaks = before !== "" && plain(label).includes(before), start = (one: string, said: string) => one.startsWith(said) && !/^[\p{L}\d]/u.test(one.slice(said.length));
      const found = [has.indexOf(own), ...speaks ? [has.indexOf(last)] : [], has.findIndex((one) => start(one, own)), ...speaks ? [has.findIndex((one) => start(one, last))] : [], has.findIndex((one) => one.length > 3 && own.length > 3 && sameStep(one, own) >= 0.85)].find((place) => place >= 0);
      if (found !== undefined && ![...at.values()].includes(found)) { at.set(value, found); named += Number(speaks); }
    }
    if (at.size && at.size * 2 >= values.length && (!best || at.size > best.at.size || at.size === best.at.size && (named > best.named || named === best.named && all.length < best.values.length))) best = { id, label, at, values: all, of, named };
  }
  return best;
}

/** Holds every case against the times of the drawing. `left`: the ones set aside by hand. */
export function* modelDeadlinesSlices(own: OwnModel, { table: { names, offsets, steps, ends, columns }, running, end }: Pick<LogCases, "table" | "running" | "end">, how: DeadlineClock): Slices<DeadlineKept[]> {
  const place = new Map(names.map((name, step) => [name, step])), size = offsets.length - 1, kept: DeadlineKept[] = [];
  const drawn = drawnDeadlines(own, names), byStep = new Map<string | null, string[]>();
  for (const { at, only } of drawn) if (only) { const held = byStep.get(at); if (held) held.push(only.value); else byStep.set(at, [only.value]); }
  const columnOf = new Map([...byStep].map(([at, values]) => [at, valueColumn(values, columns)]));
  for (let deadline of drawn) {
    yield;
    // A time for cases the log cannot tell from the others is held against none.
    const column = deadline.only && columnOf.get(deadline.at), value = column?.at.get(deadline.only!.value);
    if (deadline.only && value === undefined) continue;
    if (column) deadline = { ...deadline, only: { ...deadline.only!, column: column.label, shown: column.values[value!] } };
    const holds = column ? (index: number) => column.of[index] === value : null;
    const FROM = 1, BY = 2, THEN = 4, AHEAD = 8, ELSEWHERE = 16, role = new Uint8Array(names.length), { took, late, soon } = readingOf(deadline.time, how), { kind } = deadline, tells = deadline.then.size > 0;
    for (const [all, bit] of [[deadline.from, FROM], [deadline.by, BY], [deadline.then, THEN], [deadline.earlier ?? [], AHEAD], [deadline.elsewhere ?? [], ELSEWHERE]] as const) for (const name of all) role[place.get(name)!] |= bit;
    const lasted: number[] = [], broken: DeadlineCase[] = [];
    let of = 0, over = 0, followed = 0, farther = 0;
    yield* inChunks(size, (first, last) => { for (let index = first; index < last; index++) {
      if (holds && !holds(index)) continue;
      let since = NaN, open = false, begun = false, last = -1, then = false, asked = false, past = false, came = false, ahead = NaN, far = false, worst: DeadlineCase | null = null;
      const wrong = (one: Omit<DeadlineCase, "index">) => { if (!worst || (one.how === "soon" ? one.took < worst.took : one.took > worst.took || worst.how === "soon")) worst = { index, ...one }; };
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at], is = role[step], time = ends[at];
        if (!is) continue;
        if (deadline.whole) { if (is & FROM && !begun) { begun = open = true; since = time; } if (is & BY && begun && !Number.isNaN(time)) last = at; continue; }
        if (is & ELSEWHERE) { open = false; begun = true; }
        // Round RN: "Geldwäsche geprüft" left out: the time to the next step runs from the one before it.
        if (is & AHEAD && !begun && !Number.isNaN(time)) ahead = time;
        if (is & BY && !begun && !Number.isNaN(ahead)) { since = ahead; open = far = true; begun = true; }
        if (open && is & BY && !Number.isNaN(time) && !Number.isNaN(since)) {
          const own_ = took(since, time);
          asked = true;
          lasted.push(own_);
          if (kind === "pause") { if (soon(since, time)) wrong({ took: own_, how: "soon", step }); }
          else if (late(since, time)) { past = true; if (!then) wrong({ took: own_, how: "late", step }); }
          open = false;
        } else if (open && !then && is & THEN && !Number.isNaN(time) && !Number.isNaN(since)) {
          asked = came = then = true;
          if (soon(since, time)) wrong({ took: took(since, time), how: "soon", step }); else past = true;
        }
        if (is & FROM) { since = time; open = begun = true; then = false; }
      }
      // Of the whole case the last of the steps that can end it counts.
      if (last >= 0 && running[index] !== RUNNING && !Number.isNaN(since)) { const own_ = took(since, ends[last]); asked = true; open = false; lasted.push(own_); if (late(since, ends[last])) { past = true; wrong({ took: own_, how: "late", step: steps[last] }); } }
      if (open && !then && kind !== "pause" && (deadline.alone || deadline.whole) && running[index] === RUNNING && !Number.isNaN(end) && late(since, end)) { asked = past = true; wrong({ took: took(since, end), how: "waits", step: null }); }
      of += Number(asked); over += Number(past); followed += Number(came); farther += Number(far && asked);
      if (worst) broken.push(worst);
    } });
    if (of) kept.push({ deadline: tells || kind !== "timer" ? deadline : { ...deadline, then: new Set() }, of, over, followed, broken, ...(farther ? { farther } : {}), ...(holds ? { holds } : {}), typical: lasted.length ? middleOf(Float64Array.from(lasted).sort()) : NaN });
  }
  return kept;
}

/** By hand: a time that is not meant so is set aside, as a choice's column is (own-model.ts). */
export const setAside = ({ columns }: Pick<OwnModel, "columns">, { deadline: { id } }: Pick<DeadlineKept, "deadline">): boolean => columns?.get(id) === "";

const count = (value: number) => value.toLocaleString("en-US");
/** ", with Priority “P1”": whom a time is for. */
const whom = ({ only }: Pick<Deadline, "only">) => only?.column ? ` with ${only.column} “${only.shown}”` : "";
const verb = (value: number, many: string, one: string) => value === 1 ? one : many;

/** "“Unterlagen prüfen”: innerhalb von 2 Arbeitstagen"; a clock by its own name. */
export const deadlineName = ({ text, at }: Pick<Deadline, "text" | "at">): string => at === null || at === text ? `“${text}”` : `“${at}”: ${text}`;
/** How long a case took, in the units the time is counted in. */
export const tookWords = ({ time }: Pick<Deadline, "time">, how: DeadlineClock, long: (seconds: number) => string): ((seconds: number) => string) => { const { words } = readingOf(time, how); return (seconds) => words(seconds, long); };

/** What does not keep to it, a sentence each, and one for how it goes otherwise. */
export function deadlineWords({ deadline: { kind, time, from, by, then, leads, only }, of, over, followed, broken, farther = 0, typical }: DeadlineKept, long: (seconds: number) => string): { broken: string[]; line: string } {
  const lasts = saidWords(time), told: string[] = [], late = broken.filter(({ how }) => how === "late").length, waits = broken.filter(({ how }) => how === "waits").length, soon = broken.filter(({ how }) => how === "soon").length, all = late + waits;
  const still = waits ? all === 1 ? " It still waits." : waits === all ? " They still wait." : ` ${count(waits)} of them still ${verb(waits, "wait", "waits")}.` : "", after = from.size <= 2 ? ` after ${quoted(from)}` : "";
  const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}${whom({ only })}`;
  const usual = Number.isNaN(typical) ? "" : `Typically it takes ${long(typical)}`;
  if (kind === "pause") {
    if (soon) told.push(`${count(soon)} of ${cases(of)} ${verb(soon, "come", "comes")} to ${quoted(by)} sooner than ${lasts}${after}.`);
    return { broken: told, line: `${soon ? "" : `${of === 1 ? "The one case comes" : `All ${cases(of)} come`} to ${quoted(by)} ${lasts} or more${after}. `}${usual}.` };
  }
  if (time.same) {
    const day = from.size <= 2 ? `the day of ${quoted(from)}` : "that day";
    if (all) told.push(`${count(all)} of ${cases(of)} ${verb(all, "come", "comes")} to ${quoted(by)} only after ${day}.${still}`);
    return { broken: told, line: `${all ? "" : `${of === 1 ? "The one case comes" : `All ${cases(of)} come`} to ${quoted(by)} on ${day}. `}${usual ? `${usual}.` : ""}` };
  }
  if (kind === "within" || !then.size) {
    if (all) told.push(`${count(all)} of ${cases(of)} ${verb(all, "take", "takes")} longer than ${lasts} to come to ${quoted(by)}${after}.${still}`);
    const next = kind === "timer" ? all ? leads ? ` What is to follow then, “${leads}”, is not in the log.` : " The model ends then." : "" : "";
    return { broken: told, line: `${all ? "" : `${of === 1 ? "The one case comes" : `All ${cases(of)} come`} to ${quoted(by)} within ${lasts}${after}. `}${usual ? `${usual}.` : ""}${next}${farther ? ` ${farther === of ? "They" : `${count(farther)} of them`} left out ${quoted(from)} and ${verb(farther, "are", "is")} counted from the step before.` : ""}`.trim() };
  }
  if (all) told.push(`${count(all)} of the ${cases(over)} that ${verb(over, "wait", "waits")} longer than ${lasts} for ${quoted(by)}${after} ${verb(all, "do", "does")} not go on to ${quoted(then)}.${still}`);
  if (soon) told.push(`${count(soon)} of the ${cases(followed)} that ${verb(followed, "go", "goes")} on to ${quoted(then)} ${verb(soon, "do", "does")} so before the ${lasts} are over.`);
  return { broken: told, line: `${!over ? `${of === 1 ? "The one case comes" : `All ${cases(of)} come`} to ${quoted(by)} within ${lasts}${after}. ` : !told.length ? `Of ${cases(of)} ${count(over)} ${verb(over, "wait", "waits")} longer than ${lasts} for ${quoted(by)}, and ${over === 1 ? "it goes" : "all go"} on to ${quoted(then)}. ` : ""}${usual ? `${usual} to come to ${quoted(by)}.` : ""}`.trim() };
}

/** The cases meant, as a filter and the comparison name them. */
export function deadlinePicked({ deadline: { kind, time, by, then, only }, broken }: DeadlineKept): string {
  const lasts = saidWords(time), cases = `cases${whom({ only })}`;
  if (time.same) return `${cases} that come to ${quoted(by)} only on a later day`;
  if (kind === "pause") return `${cases} that come to ${quoted(by)} sooner than ${lasts}`;
  if (then.size && broken.some(({ how }) => how === "soon")) return `${cases} that do not keep to the ${lasts} for ${quoted(by)}`;
  return `${cases} that take longer than ${lasts} to come to ${quoted(by)}${then.size ? ` and do not go on to ${quoted(then)}` : ""}`;
}
/** "“Unterlagen geprüft” after 3.2 working days": what a case did instead. */
export function deadlineCaseWords({ how, step, took }: DeadlineCase, names: readonly string[], words: (seconds: number) => string): string {
  return how === "waits" ? `waits for ${words(took)} now` : `“${names[step!]}” after ${words(took)}`;
}

/** The time as a rule the cases are held to, for with which value it is broken most often and since when. */
export function deadlineRule({ deadline, broken, of, holds }: DeadlineKept, { table: { names, offsets, steps }, running }: Pick<LogCases, "table" | "running">): RuleResult {
  const wrong = new Set(broken.map(({ index }) => index)), asks = names.map((name) => deadline.by.has(name) || deadline.then.has(name)), starts = names.map((name) => deadline.from.has(name)), ahead = names.map((name) => deadline.earlier?.has(name) ?? false), elsewhere = names.map((name) => deadline.elsewhere?.has(name) ?? false), met = new Int8Array(offsets.length - 1);
  for (let index = 0; index < met.length; index++) {
    if (holds && !holds(index)) { met[index] = NOT_FOR; continue; }
    let from = false, asked = false, early = false;
    for (let at = offsets[index]; at < offsets[index + 1] && !asked; at++) { if ((from || early) && asks[steps[at]]) asked = true; if (ahead[steps[at]]) early = true; if (elsewhere[steps[at]]) from = early = false; if (starts[steps[at]]) from = true; }
    met[index] = wrong.has(index) ? MISSED : asked && !(deadline.whole && running[index] === RUNNING) ? MET : from && running[index] === RUNNING ? OPEN : NOT_FOR;
  }
  return { rule: { kind: "has", a: "", b: "" }, met, kept: { met: of - wrong.size, missed: wrong.size }, broken: [...wrong], how: null, groups: null, missing: null, cut: 0 };
}

/** On the drawing: how many cases are late or too soon, above the step or clock the time stands at. */
export function withDeadlines(figures: ReadonlyMap<string, StepFigure>, kept: readonly DeadlineKept[], own: Pick<OwnModel, "columns">, long: (deadline: Deadline) => (seconds: number) => string): Map<string, StepFigure> {
  const all = new Map(figures);
  for (const one of kept) {
    if (setAside(own, one) || one.deadline.whole) continue;
    const { id } = one.deadline, late = one.broken.filter(({ how }) => how !== "soon").length, soon = one.broken.length - late, before = all.get(id), { broken, line } = deadlineWords(one, long(one.deadline));
    const wrong = [before?.wrong, late ? `${count(late)} late` : null, soon ? `${count(soon)} too soon` : null].filter(Boolean).join(" · ") || null;
    all.set(id, { figure: null, tint: 0, absent: false, ...before, wrong, title: [before?.title ?? deadlineName(one.deadline), ...broken, line].join("\n") });
  }
  return all;
}

/** The times for a workbook: how many cases keep to each, and each that does not. */
export function deadlineTables(kept: readonly DeadlineKept[], traces: readonly Trace[], names: readonly string[]): SheetTable[] {
  if (!kept.length) return [];
  const wrong = kept.flatMap(({ deadline, broken }) => broken.map(({ index, took, how, step }) => [traces[index].case_id, deadlineName(deadline), how === "soon" ? "too soon" : how === "waits" ? "still waits" : "late", step === null ? "" : names[step], took / 3600]));
  return [
    { name: "Times in the model", columns: [{ header: "In the model" }, { header: "Time" }, { header: "From" }, { header: "To" }, { header: "Then" }, { header: "Cases", kind: "count" }, { header: "Take longer", kind: "count" }, { header: "Do not keep to it", kind: "count" }, { header: "Typically (hours)", kind: "hours" }],
      rows: kept.map(({ deadline, of, over, broken, typical }) => [deadlineName(deadline), saidWords(deadline.time), [...deadline.from].join(", "), [...deadline.by].join(", "), [...deadline.then].join(", "), of, deadline.kind === "pause" ? null : over, broken.length, Number.isNaN(typical) ? null : typical / 3600]) },
    ...(wrong.length ? [{ name: "Not in time", columns: [{ header: "Case" }, { header: "In the model" }, { header: "It is" }, { header: "Step" }, { header: "After (hours)", kind: "hours" as const }], rows: wrong }] : []),
  ];
}
