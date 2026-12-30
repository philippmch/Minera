// Round QO: events that came after the open log, held against what its cases do. The page behind "Events as they come in" replayed
// the open log against itself, which never leaves its own order, and counted "unusual steps" of a newer file without naming them;
// a case that had begun before the newer file did was unusual for that alone.
import { csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { guessCsvRoles } from "./csv-column-guess";
import { completeRecordsEnd } from "./csv-date-time";
import { columnLabel } from "./case-target";
import { fieldsAt, headedTable, type ParsedTable } from "./lookup-join";
import { compareMedians, eventTimes, type SpanMeasure } from "./attribute-breakdown";
import { stepsIn } from "./lean-cases";
import { leastGap } from "./least-gap";
import { inChunks, inSlices, turnTaker, wholly, type Slices } from "./slices";
import type { SheetTable } from "./sheet-export";
import { ascending } from "./sorted";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { MineraExport, Trace } from "./types";
import { element, EVENT, unpackedXes, valueOf, xesParts } from "./xes-text";

export interface EventColumns { caseColumn?: string; activityColumn?: string; timestampColumn?: string; resourceColumn?: string; lifecycleColumn?: string; }
export interface NewerCase { id: string; steps: string[]; /** Round QP: when each was done (ms), NaN where that cannot be read. */ at: number[]; /** Round QR: what each says in the columns asked for beside these, in their order. */ more?: (readonly string[])[]; }

/** Which columns hold the case, the step and its time: those of the open log where the file has them, else what the values say. */
export function newerColumns({ names, rows }: ParsedTable, own?: EventColumns | null): EventColumns {
  const same = own?.caseColumn && own.activityColumn && [own.caseColumn, own.activityColumn, own.timestampColumn].every((name) => !name || names.includes(name));
  if (same) return own!;
  const { caseColumn, activityColumn, timestampColumn, resourceColumn, lifecycleColumn } = guessCsvRoles(names, rows.slice(0, 200));
  return { caseColumn, activityColumn, timestampColumn, resourceColumn, lifecycleColumn };
}

/** Round QR: beside the columns' ids ("case:Site", "event:Amount"), who did a step and whether it was started or done. */
export const WHO = "who", LIFECYCLE = "lifecycle";
/** Which column of the file each of these is, -1 for none: one of the case may be written "case:Site" or "Site". */
const placesOf = (more: readonly string[], names: readonly string[], roles: EventColumns): number[] => more.map((id) => {
  if (id === WHO) return names.indexOf(roles.resourceColumn ?? "");
  if (id === LIFECYCLE) return names.indexOf(roles.lifecycleColumn ?? "");
  const label = columnLabel(id), whole = names.indexOf(`case:${label}`), own = names.indexOf(label);
  return id.startsWith("case:") && whole >= 0 || own < 0 ? whole : own;
});

interface Happened { step: string; at: number; more?: readonly string[]; }
/** The rows of a table of events gathered by their case, each with its steps in the order of their times (of the rows where a time cannot be read). */
class GatheredCases {
  private cases = new Map<string, Happened[]>();
  private words = new Map<string, string>();
  private up = 0;
  private down = 0;
  private last = NaN;
  constructor(private dayFirst: boolean) {}
  add(id: string | undefined, step: string | undefined, time: string | undefined, more?: readonly string[]): void {
    const key = id?.trim(), done = step?.trim();
    if (!key || !done) return;
    let events = this.cases.get(key);
    if (!events) this.cases.set(ownText(key), events = []);
    const at = time === undefined ? NaN : parseStartTime(time, this.dayFirst);
    if (at > this.last) this.up++; else if (at < this.last) this.down++;
    this.last = at;
    events.push(more ? { step: this.word(done), at, more: more.map((text) => text && this.word(text)) } : { step: this.word(done), at });
  }
  private word(text: string): string {
    let word = this.words.get(text);
    if (word === undefined) this.words.set(word = ownText(text), word);
    return word;
  }
  *all(): Slices<NewerCase[]> {
    const found = [...this.cases], out: NewerCase[] = [];
    this.cases.clear();
    // A file with its newest rows on top has steps of one minute the wrong way round too.
    const turned = this.down > this.up;
    yield* inChunks(found.length, (start, stop) => { for (let at = start; at < stop; at++) { const [key, events] = found[at]; if (turned) events.reverse(); out.push(caseOf(key, events)); } });
    return out;
  }
}
/** Round QQ: a text of its own: one cut out of a piece of the file keeps all of that piece in memory. */
const ownText = (text: string): string => JSON.parse(JSON.stringify(text)) as string;

/** The cases of a table of events. */
export function newerCases({ names, rows }: ParsedTable, { caseColumn, activityColumn, timestampColumn }: EventColumns): NewerCase[] {
  const id = names.indexOf(caseColumn ?? ""), step = names.indexOf(activityColumn ?? ""), time = names.indexOf(timestampColumn ?? "");
  if (id < 0 || step < 0) return [];
  const gathered = new GatheredCases(time >= 0 && dayFirstColumn(rows.slice(0, HEAD_ROWS).map((row) => row[time] ?? "")));
  for (const row of rows) gathered.add(row[id], row[step], time < 0 ? undefined : row[time] ?? "");
  return wholly(gathered.all());
}
/** Rows by which a column of dates is read with the day or the month first. */
const HEAD_ROWS = 5_000;

export interface NewerTable { names: string[]; roles: EventColumns; cases: NewerCase[]; }
/**
 * Round QQ: the cases of a table file read a piece at a time, or why there are none. Read whole and split into every cell, a file
 * of 480,000 rows held the page for a second, and one above 64 MB was refused.
 */
export async function newerTableCases(file: File, own?: EventColumns | null, signal?: AbortSignal, more: readonly string[] = []): Promise<NewerTable | string> {
  const table = await headedTable(file), turn = turnTaker(signal);
  let names: string[] = [], delimiter = ",", roles: EventColumns | null = null, wanted: number[] = [], places: number[] = [], besides: number[] = [], gathered: GatheredCases | null = null, carry = "", rows = 0;
  const take = async (text: string) => {
    let records = csvRecords(text, false, Number.POSITIVE_INFINITY);
    if (!roles) {
      if (!records.length) return;
      delimiter = delimiterForHeader(file.name, records[0], records.slice(1, 21)) ?? ",";
      names = csvHeaderNames(records[0], delimiter).map((field) => field.trim());
      const head = records.slice(1, HEAD_ROWS + 1).map((record) => csvHeaderNames(record, delimiter));
      roles = newerColumns({ name: file.name, names, rows: head }, own);
      const columns = [roles.caseColumn, roles.activityColumn, roles.timestampColumn].map((name) => name ? names.indexOf(name) : -1);
      const beside = placesOf(more, names, roles);
      wanted = [...new Set([...columns, ...beside].filter((column) => column >= 0))].sort((a, b) => a - b);
      places = columns.map((column) => wanted.indexOf(column));
      besides = beside.map((column) => wanted.indexOf(column));
      gathered = new GatheredCases(columns[2] >= 0 && dayFirstColumn(head.map((row) => row[columns[2]] ?? "")));
      records = records.slice(1);
    }
    rows += records.length;
    if (places[0] < 0 || places[1] < 0) return;
    for (let at = 0; at < records.length; at++) {
      const cells = fieldsAt(records[at], delimiter, wanted);
      gathered!.add(cells[places[0]], cells[places[1]], places[2] < 0 ? undefined : cells[places[2]], more.length ? besides.map((place) => cells[place]?.trim() ?? "") : undefined);
      if (at % 512 === 511) await turn();
    }
  };
  const reader = table.stream().pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (!done) { carry += value; if (carry.length < PIECE) continue; }
    const end = done ? carry.length : completeRecordsEnd(carry);
    if (end) { await take(carry.slice(0, end)); carry = carry.slice(end); }
    await turn();
    if (done) break;
  }
  if (!rows || !roles) return "has no rows";
  return { names, roles, cases: await inSlices(gathered!.all(), signal) };
}
/** Characters read at once. */
const PIECE = 1 << 20;
function caseOf(id: string, events: Happened[]): NewerCase {
  if (!events.some(({ at }) => Number.isNaN(at))) events.sort((a, b) => a.at - b.at);
  return { id, steps: events.map(({ step }) => step), at: events.map(({ at }) => at), ...(events[0]?.more ? { more: events.map(({ more }) => more!) } : {}) };
}

const TRACE = /<trace\b[^>]*>[\s\S]*?<\/trace>/g, NAME = element("concept:name"), TIME = element("time:timestamp");
/** Round QP: the cases of an XES log, plain or packed, read a part at a time. */
export async function newerXesCases(file: File, signal?: AbortSignal, more: readonly string[] = []): Promise<NewerCase[]> {
  const cases = new Map<string, Happened[]>(), keys = more.map((id) => element(id === WHO ? "org:resource" : id === LIFECYCLE ? "lifecycle:transition" : columnLabel(id)));
  for await (const part of xesParts(await unpackedXes(file))) {
    signal?.throwIfAborted();
    for (const trace of (await part.text()).match(TRACE) ?? []) {
      const first = trace.search(/<event\b/), head = first < 0 ? trace : trace.slice(0, first), id = valueOf(head, NAME);
      if (!id) continue;
      let events = cases.get(id);
      if (!events) cases.set(id, events = []);
      const ofCase = keys.map((key) => valueOf(head, key).trim());
      for (const event of trace.match(EVENT) ?? []) { const step = valueOf(event, NAME); if (step) events.push({ step, at: parseStartTime(valueOf(event, TIME), false), ...(more.length ? { more: keys.map((key, at) => valueOf(event, key).trim() || ofCase[at]) } : {}) }); }
    }
  }
  return [...cases].filter(([, events]) => events.length).map(([id, events]) => caseOf(id, events));
}

/** Round QQ: the steps of each trace of an XES log, in the file's order. */
export async function* xesSteps(file: File, signal?: AbortSignal): AsyncGenerator<string[], void> {
  for await (const part of xesParts(await unpackedXes(file))) {
    signal?.throwIfAborted();
    for (const trace of (await part.text()).match(TRACE) ?? []) yield (trace.match(EVENT) ?? []).map((event) => valueOf(event, NAME) ?? "");
  }
}

/** A case of both: what the open log has of it, then what is new; steps both files have at the seam are counted once. */
export function continued(before: readonly string[], after: readonly string[]): { steps: string[]; from: number } {
  for (let both = Math.min(before.length, after.length); both > 0; both--) {
    let at = 0;
    while (at < both && before[before.length - both + at] === after[at]) at++;
    if (at === both) return { steps: [...before, ...after.slice(both)], from: before.length };
  }
  // The newer file may have the case from its start, further on or told otherwise.
  if (after.length > 1 && before[0] === after[0] && before[1] === after[1]) return { steps: [...after], from: 0 };
  return { steps: [...before, ...after], from: before.length };
}

export type Oddity = { kind: "step"; step: string } | { kind: "start"; step: string } | { kind: "next"; from: string; step: string };
export interface NewerFound {
  cases: number; events: number;
  /** So many of them had begun in the open log. */ known: number;
  /** Round QP: not one of their steps is a step of the open log. */ strange: boolean;
  odd: { id: string; /** Round QQ: the open log has it as well. */ known: boolean; oddities: Oddity[]; last: string }[];
  /** Each thing the open log never does, the most cases first; Round QU: with the cases. */ kinds: { oddity: Oddity; cases: number; ids: string[] }[];
}
const keyOf = (oddity: Oddity) => JSON.stringify(oddity);

/** What the newer cases do that no case of the open log does. */
export const newerOddities = (newer: readonly NewerCase[], data: Pick<MineraExport, "activities" | "edges">, traces: readonly Trace[]): NewerFound => wholly(newerOdditySlices(newer, data, traces));
/** Round QQ: the same in slices. */
export function* newerOdditySlices(newer: readonly NewerCase[], data: Pick<MineraExport, "activities" | "edges">, traces: readonly Trace[]): Slices<NewerFound> {
  const names = data.activities.map(({ name }) => name), numbers = new Map(names.map((name, index) => [name, index])), follows = new Set(data.edges.map(({ source, target }) => `${source}>${target}`)), wanted = new Map(newer.map((each) => [each.id, each]));
  const before = new Map<string, string[]>();
  yield* inChunks(traces.length, (start, stop) => { for (let index = start; index < stop; index++) { const trace = traces[index]; if (wanted.has(trace.case_id)) before.set(trace.case_id, Array.from(stepsIn(trace), (step) => names[step])); } });
  const odd: NewerFound["odd"] = [], kinds = new Map<string, NewerFound["kinds"][number]>();
  let events = 0, strange = newer.length > 0;
  yield* inChunks(newer.length, (start, stop) => { for (const { id, steps: fresh } of newer.slice(start, stop)) {
    events += fresh.length;
    if (strange && fresh.some((step) => numbers.has(step))) strange = false;
    const old = before.get(id), { steps, from } = old ? continued(old, fresh) : { steps: fresh, from: 0 }, found = new Map<string, Oddity>();
    for (let at = from; at < steps.length; at++) {
      const own = numbers.get(steps[at]), last = at ? numbers.get(steps[at - 1]) : undefined;
      let oddity: Oddity | null = null;
      if (own === undefined) oddity = { kind: "step", step: steps[at] };
      else if (!at) { if (!data.activities[own].start_count) oddity = { kind: "start", step: steps[at] }; }
      else if (last !== undefined && !follows.has(`${last}>${own}`)) oddity = { kind: "next", from: steps[at - 1], step: steps[at] };
      if (oddity) found.set(keyOf(oddity), oddity);
    }
    if (!found.size) continue;
    odd.push({ id, known: old !== undefined, oddities: [...found.values()], last: steps[steps.length - 1] });
    for (const [key, oddity] of found) { const kind = kinds.get(key); if (kind) { kind.cases++; kind.ids.push(id); } else kinds.set(key, { oddity, cases: 1, ids: [id] }); }
  } });
  return { cases: newer.length, events, known: before.size, strange, odd, kinds: [...kinds.values()].sort((a, b) => b.cases - a.cases) };
}

/** Round QQ: the cases with something new as a sheet, and those at a step for unusually long. */
export function newerTables({ odd }: Pick<NewerFound, "odd">, there: readonly StillThere[], own: string, kept: readonly SheetTable[] = []): SheetTable[] {
  const words = (known: boolean) => known ? "yes" : "no";
  return [
    ...kept,
    ...odd.length ? [{ name: "New about them", columns: [{ header: "Case" }, { header: "What is new about it" }, { header: "Last step" }, { header: `Begun in ${own}` }], rows: odd.map(({ id, oddities, last, known }) => [id, oddities.map(oddityWords).join("; "), last, words(known)]) }] : [],
    ...there.length ? [{ name: "Long at a step", columns: [{ header: "Case" }, { header: "Last step" }, { header: "There for (hours)", kind: "hours" as const }, { header: "95% went on within (hours)", kind: "hours" as const }, { header: `Begun in ${own}` }], rows: there.map(({ id, step, seconds, usual, known }) => [id, step, seconds / 3600, usual / 3600, words(known)]) }] : [],
  ];
}

/** "“Paid” straight after “Received”". */
export const oddityWords = (oddity: Oddity): string => oddity.kind === "step" ? `“${oddity.step}”, a step this log does not have` : oddity.kind === "start" ? `begins with “${oddity.step}”` : `“${oddity.step}” straight after “${oddity.from}”`;

/** Round QP: a wait that has become longer: how long “step” typically comes after “from” in the newer cases, and in the open log. */
export interface LongerNow { from: string; step: string; times: number; now: number; before: number; }
/** A case at a step for longer than nearly every case of the open log ever was before it went on. */
export interface StillThere { id: string; /** Round QQ: the open log has it as well. */ known: boolean; step: string; seconds: number; usual: number; }
export interface NewerTimes { longer: LongerNow[]; there: StillThere[]; /** When the newer file ends. */ until: number; /** Waits that could be held against the log's. */ waits: number; }

/** Nearly every case goes on from a step within what this share of them took; cases stay for good at one that fewer than so many go on from, or that was seen less often. */
const NEARLY_ALL = 0.95, GO_ON = 0.8, SEEN = 20;

/**
 * Which steps take longer in the newer events than in the open log, and which cases have been at one for unusually long when the file ends.
 * What has become quicker is not told: a file of a week holds no wait of a month, whatever the process does.
 */
export function* newerTimesSlices(newer: readonly NewerCase[], data: Pick<MineraExport, "activities">, traces: readonly Trace[], measure: SpanMeasure): Slices<NewerTimes> {
  const names = data.activities.map(({ name }) => name), numbers = new Map(names.map((name, index) => [name, index])), wanted = new Set(newer.map(({ id }) => id)), wide = names.length + 1;
  // What the open log did between two steps, for the pairs the newer cases have, and how long cases stay at the steps they are at now.
  const lasts = new Map<string, { step: number; at: number }>();
  yield* inChunks(traces.length, (start, stop) => {
    for (let index = start; index < stop; index++) if (wanted.has(traces[index].case_id)) {
      const steps = stepsIn(traces[index]), at = eventTimes(traces[index]);
      if (at.length) lasts.set(traces[index].case_id, { step: steps[at.length - 1], at: at[at.length - 1] });
    }
  });
  const fresh = new Map<number, number[]>(), ends: { id: string; step: number; at: number }[] = [];
  let until = -Infinity;
  yield* inChunks(newer.length, (start, stop) => { for (const { id, steps, at } of newer.slice(start, stop)) {
    let before = lasts.get(id) ?? null, moved = !before;
    for (let place = 0; place < steps.length; place++) {
      const step = numbers.get(steps[place]) ?? -1, time = at[place];
      if (Number.isNaN(time) || before && !moved && time <= before.at) continue;
      if (time > until) until = time;
      if (before && before.step >= 0 && step >= 0) {
        const wait = measure(before.at, time);
        if (wait >= 0) { const key = before.step * wide + step, own = fresh.get(key); if (own) own.push(wait); else fresh.set(key, [wait]); }
      }
      before = { step, at: time }; moved = true;
    }
    if (before && moved && before.step >= 0) ends.push({ id, ...before });
  } });
  const old = new Map([...fresh.keys()].map((key) => [key, [] as number[]])), at = new Map(ends.map(({ step }) => [step, { left: [] as number[], times: 0 }]));
  yield* inChunks(traces.length, (start, stop) => {
    for (let index = start; index < stop; index++) {
      const steps = stepsIn(traces[index]), times = eventTimes(traces[index]);
      for (let place = 0; place < times.length; place++) {
        const own = at.get(steps[place]);
        if (own) own.times++;
        if (place + 1 >= times.length) continue;
        const pair = old.get(steps[place] * wide + steps[place + 1]);
        if (!own && !pair) continue;
        const wait = measure(times[place], times[place + 1]);
        if (wait >= 0) { pair?.push(wait); own?.left.push(wait); }
      }
    }
  });
  const longer: LongerNow[] = [], least = leastGap(traces);
  let waits = 0;
  for (const [key, own] of fresh) {
    const before = old.get(key)!;
    if (before.length) waits += own.length;
    const all = new Float64Array(own.length + before.length);
    all.set(own); all.set(before, own.length);
    const apart = compareMedians(ascending(all), ascending(own), least, true, fresh.size);
    if (apart && apart.median > apart.othersMedian) longer.push({ from: names[Math.floor(key / wide)], step: names[key % wide], times: own.length, now: apart.median, before: apart.othersMedian });
    yield;
  }
  longer.sort((a, b) => (b.now - b.before) * b.times - (a.now - a.before) * a.times);
  const usual = new Map<number, number>();
  for (const [step, { left, times }] of at) if (left.length >= SEEN && left.length >= GO_ON * times) { const sorted = ascending(left); usual.set(step, sorted[Math.min(sorted.length - 1, Math.floor(NEARLY_ALL * sorted.length))]); }
  const there = ends.flatMap(({ id, step, at: since }) => { const most = usual.get(step), seconds = measure(since, until); return most !== undefined && seconds > most && seconds - most >= least ? [{ id, known: lasts.has(id), step: names[step], seconds, usual: most }] : []; });
  return { longer, there: there.sort((a, b) => b.seconds - b.usual - (a.seconds - a.usual)), until, waits };
}
