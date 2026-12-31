// Round LM-C25: why a path of the Process map waits, and how the cases
// ending at a step end.
//
// A click on a path shows how long cases wait between the two steps. The
// wait often depends on what the case did before: on receipt.xes the wait
// from "T04 Determine confirmation of receipt" to "T05 Print and send
// confirmation of receipt" is 23 seconds, unless the case went through "T10
// Determine necessity to stop indication" first (6 hours). Each step a case
// took before the path's first step is compared, on that same path, with the
// times the path was taken without it: only the history differs, not the
// way in (comparing all waits before "T05" mixes up which step came right
// before it, and the map shows that already). Who did the first step, the
// columns it carried and the case's own columns are compared the same way.

import { cellAt, columnsOf, leanLog } from "./lean-cases";
import { leastGap, leastOfWaits } from "./least-gap";
import type { WeekFinding } from "./week-times";
import { apart, comparable, compareMedians, DURATION_CASES, eventTimes, numberOrClock, restatesSpan, saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { caseStarts, codedColumn } from "./event-codes";
import { caseSteps, HOLD_COLUMN, type StartSource, type StepInstance } from "./step-durations";
import { saysStepLength } from "./step-lengths";
import type { Trace, TraceEvent } from "./types";
import { numberList, numbersOf, placeList, Runs } from "./number-list";
import type { SheetTable } from "./sheet-export";
import { inChunks, wholly, type Slices } from "./slices";
import { ascending, inOrder, orderOf } from "./sorted";
import { standIns, STANDING_TIMES } from "./stand-ins";
import { longDuration, middleOf } from "./timing-overview";
import { amountKind } from "./case-amounts";
import { cutShort } from "./case-columns";
import { countsWork, NUMBERS_NAME, withoutPrices } from "./case-counts";
import { personNamed, subjectNamed } from "./csv-column-guess";
import { numbersOfThings, readsAsMeasure, writtenAsCodes } from "./measures";
import { bareNumber, numbersInOrder, withNumbers, otherNumbersWords, type OtherNumber } from "./numbers-in-order";
import { bandLabel, bandWords, fromWords, numberBandsOf } from "./number-bands";
import { atUsual, paceOf, paceWords, sameWords, scaleOf, type Pace, type PaceFound } from "./step-pace";

export interface PathWaitReason {
  /** "step": the case went through `step` before; "value": the path's first step had the value (`level` "event"), or the case has it ("case"). */
  kind: "step" | "value";
  /** The earlier step, by index in the log's activities (-1 for a value). */
  step: number;
  /** The step's name, or the column's. */
  name: string;
  /** The value ("Risk"); "" for a step. */
  value: string;
  level?: "case" | "event";
  /** "after “Escalate”", "Team “Risk” on “Approve”", "Channel “Partner”". */
  label: string;
  /** The same without the step a value is on (the path's first step): "Team “Risk”". */
  short: string;
  /** Times the path was taken after the step (with the value), and their median wait (seconds). */
  times: number;
  median: number;
  /** The other times the path was taken, and theirs. */
  others: number;
  othersMedian: number;
  /** Others taken (nearly) the same times, named once in this line. */
  also?: string[];
  /** The cases with these times, for a filter by value (ids; empty for a step, filtered by its name). */
  ids: string[];
  /** Round LM-C204: the step's times grow evenly with this column (step-pace.ts): the times are those of the larger counts, and of the smaller ones. */
  pace?: Pace;
  /** Round LM-C204: the times are what they would be with the usual count of a column the step's times grow with. */
  same?: { of: string; usual: number };
}

/** Two sets of times this alike (shared over either's size) are one finding. */
const SAME_TIMES = 0.9;
/** A gap this share as wide (in how many times as long) without a lead's times is not the lead's. */
const GAP_STAYS = 0.75;
/** The findings told apart from each other before the few shown are picked. */
const SHORTLIST = 12;
/** A column with more values than this on the path is not compared (an id per event). */
const PATH_VALUES = 100;
/** Round LM-C158: a column of more different numbers than this says how much: its ranges are compared, as in Cases by attribute, and whole numbers different in this part of the cases number them. */
const MOST_NUMBERS = 12, EVERY_CASE = 0.9;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
/** Columns that name the step, its time or its lifecycle, not something the wait could depend on. */
const NOT_COMPARED = new Set(["concept:name", "time:timestamp", "lifecycle:transition", "start_timestamp", "case:concept:name", "@@index", "@@case_index"]);

const calendar: SpanMeasure = (start, end) => (end - start) / 1000;

/** XES' organisational keys in words ("Resource" for org:resource, round LM-C214: "Staff group" for org:group, as many logs have a "group" of their own cases beside it); other columns by their own names. */
export function columnWords(key: string): string {
  const words: Record<string, string> = { "org:resource": "Resource", "org:group": "Staff group", "org:role": "Role" };
  return words[key] ?? key;
}

interface Candidate {
  kind: "step" | "value";
  step: number;
  name: string;
  value: string;
  level?: "case" | "event";
  label: string;
  short: string;
  /** The column's key in `columnValues` when not level + name (a value of an earlier step). */
  column?: string;
  members: Members;
}
/** The times a step or value was there, by their places. */
interface Members { readonly length: number; all: () => Int32Array; }

/**
 * Round NA: a column's values and, for each, the times it was there. Found by the column's name and then by the value: a
 * text of both was put together for each value of each event (eight million of them on 860,000 events).
 */
interface ReasonColumn { id: string; values: Map<string, Gathered>; /** The value read last, and what it is one of: a case's columns say the same on event after event. */ last: string; lastFound: Gathered | null; make: (value: string) => Omit<Candidate, "members">; }
/** A candidate whose times are added one after the other. */
type Gathered = Candidate & { members: Runs };

/** `carried`: of the `some`, those the event asked about last at each step has, null for none. */
interface UnevenColumns { all: readonly string[]; some: readonly string[]; carried: (step: number, event: TraceEvent) => readonly string[] | null }
const uneven = new WeakMap<readonly Trace[], UnevenColumns>();
/** Round OR: what a step carried is asked once for each step after it, 20 million times on a million events of 45 steps a case: it is looked up once. */
function carriedOf(some: readonly string[]): UnevenColumns["carried"] {
  const events: (TraceEvent | undefined)[] = [], held: (readonly string[] | null)[] = [], among = new Set(some);
  return (step, event) => {
    if (events[step] === event) return held[step];
    const columns = columnsOf(event);
    let keys: string[] | null = null;
    if (columns && (some.length > FEW_COLUMNS || some.some((key) => key in columns))) for (const key in columns) if (among.has(key)) (keys ??= []).push(key);
    events[step] = event;
    return held[step] = keys;
  };
}
/** The event columns there are and, round NA, those some events do not have at all: only these can be told of an earlier step where a step lacks them. */
function* unevenColumnSlices(traces: readonly Trace[]): Slices<UnevenColumns> {
  const known = uneven.get(traces);
  if (known) return known;
  const lean = leanLog(traces);
  // Round NT: a big log's cases know it by the few sets of columns their events have.
  if (lean) { const events = lean.columnEvents(), some = [...events].flatMap(([key, count]) => count < lean.instants.length ? [key] : []), found = { all: [...events.keys()], some, carried: carriedOf(some) }; uneven.set(traces, found); return found; }
  const events = new Map<string, number>();
  let all = 0, before: Trace["events"][number]["attributes"], alike = 0;
  // Events that share their attributes (mine-traces.ts) have the same columns.
  const count = () => { if (alike) for (const key in before) events.set(key, (events.get(key) ?? 0) + alike); };
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const { attributes } of traces[index].events) {
    all++;
    if (attributes === before) alike++; else { count(); before = attributes; alike = 1; }
  } });
  count();
  const some = [...events].flatMap(([key, count]) => count < all ? [key] : []), found = { all: [...events.keys()], some, carried: carriedOf(some) };
  uneven.set(traces, found);
  return found;
}
/** With more of them than this, the columns an event has are gone through at once. */
const FEW_COLUMNS = 6;

/**
 * Round LM-C27: gathers the times of one thing (a path's wait, a step's own
 * duration) with what each could depend on (the steps the case took before,
 * the values of the step the time belongs to, the case's own columns), and
 * then tells which of them go with notably longer or shorter times.
 */
function reasonCollector(traces: readonly Trace[], activities: readonly string[], subject: string, exclude: ReadonlySet<number>, work = false) {
  // Round LM-C335: an order is on its way for five hours, and that its invoice takes 41 seconds for one client and 3 for the others is a fault all the same.
  const times = numberList(), least = work ? leastOfWaits(leastGap(traces)) : leastGap(traces);
  /** The case (position in `traces`) of each time. */
  const cases = placeList();
  /** Where each time's event is among its case's, and who did it where only a field of its own says so, by their place among `people` (0: nobody). */
  const eventAt = placeList(), who = placeList(), people: string[] = [""], numberOf = new Map<string, number>();
  /** The steps and values met, in the order they were. */
  const candidates: Candidate[] = [], steps: (Gathered | null | undefined)[] = [];
  for (const step of exclude) steps[step] = null;
  // By name; null for a column that is not compared.
  const earlierColumns = new Map<number, Map<string, ReasonColumn | null>>();
  /** Round LM-C204: of a step's own times, the columns that may count what there is to do, with the count each time had. */
  const counted: { label: string; level: "case" | "event"; sizes: Float64Array }[] = [];
  /** Distinct values per column, to pass over columns with one per event. */
  const columnValues = new Map<string, ReadonlyMap<string, unknown>>();
  const stepName = (step: number) => activities[step] ?? `step ${step + 1}`;
  const columnNamed = (columns: Map<string, ReasonColumn | null>, id: string, key: string, make: ReasonColumn["make"]) => {
    const column: ReasonColumn | null = NOT_COMPARED.has(key) ? null : { id, values: new Map(), last: "", lastFound: null, make };
    if (column) columnValues.set(id, column.values);
    columns.set(key, column);
    return column;
  };
  const addTo = (column: ReasonColumn | null, value: string | null | undefined, position: number) => {
    if (!column || value === null || value === undefined || value === "") return;
    let found = column.last === value ? column.lastFound : null;
    if (!found) {
      if (column.values.size > PATH_VALUES) return;
      found = column.values.get(value) ?? null;
      if (!found) { column.values.set(value, found = { ...column.make(value), members: new Runs() }); candidates.push(found); }
      column.last = value; column.lastFound = found;
      if (column.values.size > PATH_VALUES) { column.last = ""; column.lastFound = null; }
    }
    found.members.push(position);
  };
  /** Round LM-C27: a value an earlier step carried ("defectType “10” on “Analyze Defect”" before a repair). */
  const addEarlierValue = (step: number, key: string, value: string | null | undefined, position: number) => {
    let columns = earlierColumns.get(step);
    if (!columns) earlierColumns.set(step, columns = new Map());
    let column = columns.get(key);
    if (column === undefined) {
      const id = `earlier\u0000${step}\u0000${key}`;
      column = columnNamed(columns, id, key, (value) => { const label = `${columnWords(key)} “${value}” on “${stepName(step)}”`; return { kind: "value", step: -1, name: key, value, level: "event", label, short: label, column: id }; });
    }
    addTo(column, value, position);
  };
  const { all: eventKeys, some, carried } = wholly(unevenColumnSlices(traces));
  /**
   * One time: `seconds`, in case `caseIndex`, after the steps `earlier` (each with its last event before, whose
   * columns are compared too when the step the time belongs to does not carry them), of the step at place `at` among
   * the case's events (with the event `fallback` for a resource it lacks).
   */
  const time = (seconds: number, caseIndex: number, trace: Trace, earlier: Iterable<[number, TraceEvent | undefined]>, at: number, fallback?: TraceEvent) => {
    if (!Number.isFinite(seconds)) return;
    const position = times.length, event = trace.events[at], own = columnsOf(event);
    times.push(seconds);
    cases.push(caseIndex);
    eventAt.push(at);
    for (const [step, before] of earlier) {
      let taken = steps[step];
      if (taken === null) continue;
      if (!taken) { steps[step] = taken = { kind: "step", step, name: stepName(step), value: "", label: `after “${stepName(step)}”`, short: `after “${stepName(step)}”`, members: new Runs() }; candidates.push(taken); }
      taken.members.push(position);
      const keys = before && some.length ? carried(step, before) : null;
      if (keys) for (const key of keys) if (!(own && key in own)) addEarlierValue(step, key, cellAt(before!, key), position);
    }
    const resource = event.resource ?? fallback?.resource;
    let person = 0;
    if (resource && !cellAt(event, "org:resource")) { person = numberOf.get(resource) ?? 0; if (!person) numberOf.set(resource, person = people.push(resource) - 1); }
    who.push(person);
  };
  /**
   * Round NL: what the steps carried, and the cases' own columns: a column at a time once all times are known, by the
   * numbers its values were given when the log's columns were counted (event-codes.ts). Each value of each time was
   * looked up by its text, and put in a list of its own.
   */
  const gatherSlices = function* (): Slices<void> {
    if (gathered === times.length) return;
    gathered = times.length;
    const caseOf = cases.all(), at = eventAt.all(), size = at.length, starts = caseStarts(traces);
    /** The value of each time counted from 1 in the order they come (0: none), and how often each is there. */
    const values = new Uint8Array(size), counts = new Int32Array(PATH_VALUES + 1), named: string[] = [];
    const take = function* (level: "case" | "event", key: string, read: (() => boolean), ranges?: ReadonlyMap<string, string>): Slices<void> {
      yield;
      if (NOT_COMPARED.has(key)) return;
      counts.fill(0); named.length = 0;
      if (!read()) return;
      const until = new Int32Array(named.length + 2);
      for (let value = 1; value <= named.length; value++) until[value + 1] = until[value] + counts[value];
      const members = new Int32Array(until[named.length + 1]), next = until.slice();
      for (let position = 0; position < size; position++) if (values[position]) members[next[values[position]]++] = position;
      named.forEach((value, index) => {
        const own = members.subarray(until[index + 1], until[index + 2]), short = `${columnWords(key)} ${ranges ? bandWords(value) : `“${value}”`}`;
        candidates.push({ kind: "value", step: -1, name: key, value: ranges?.get(value) ?? value, level, label: level === "case" ? short : `${short} on “${subject}”`, short, members: { length: own.length, all: () => own } });
      });
    };
    /** Reads a column by its texts; false where it has too many values to be compared. */
    const byText = (textOf: (position: number) => string | null | undefined) => {
      const known = new Map<string, number>();
      let last: string | null | undefined, number = 0;
      for (let position = 0; position < size; position++) {
        const text = textOf(position);
        if (text !== last) {
          last = text;
          number = text ? known.get(text) ?? 0 : 0;
          if (text && !number) { if (named.length === PATH_VALUES) return false; known.set(text, number = named.push(text)); }
        }
        values[position] = number; counts[number]++;
      }
      return true;
    };
    /** A column by its texts, or by the ranges of its numbers. */
    const byRange = function* (level: "case" | "event", key: string, textAt: (position: number) => string | null | undefined): Slices<void> {
      yield;
      const ranges = NOT_COMPARED.has(key) ? null : yield* rangesOf(key, textAt);
      if (!ranges) yield* take(level, key, () => byText(textAt));
      else if (ranges.size) yield* take(level, key, () => byText((position) => ranges.get(textAt(position) ?? "")?.label), new Map([...ranges.values()].map(({ label, value }) => [label, value])));
    };
    const count = (level: "case" | "event", key: string, textAt: (position: number) => string | null | undefined) => {
      if (!work || NOT_COMPARED.has(key) || !countsWork(key)) return;
      const sizes = new Float64Array(size), known = new Map<string, number>();
      for (let position = 0; position < size; position++) {
        const text = textAt(position);
        if (!text || saysNothing(text)) { sizes[position] = NaN; continue; }
        let value = known.get(text);
        if (value === undefined) { if (!NUMBER.test(text.trim())) return; known.set(text, value = Number(text)); }
        sizes[position] = value;
      }
      counted.push({ label: key, level, sizes });
    };
    const persons = people.length > 1 ? who.all() : null;
    /** Round LM-C331: an amount in the very order of the times is what they cost ("Labour" of a garage, by the hour), whatever an hour does. */
    const isPrice = (key: string) => work && amountKind(key) === 2;
    /** Round LM-C183: the time itself, as a column has it: "Minutes of 140 or more: “Repair” typically takes 2.9 hours" says nothing of what makes it longer. */
    /** Round LM-C267: a step's time on hold, and its time without that (the hours clocked on a job card), are parts of the time it takes. */
    const holds = work && eventKeys.includes(HOLD_COLUMN);
    const seconds = times.all(), saysTime = (textAt: (position: number) => string | null | undefined, price = false) => restatesSpan(size, textAt, (position) => seconds[position], 1, !price)
      || holds && restatesSpan(size, textAt, (position) => seconds[position] - 3600 * (Number(cellAt(traces[caseOf[position]].events[at[position]], HOLD_COLUMN)) || 0), 1, true);
    for (const key of persons && !eventKeys.includes("org:resource") ? ["org:resource", ...eventKeys] : eventKeys) {
      if (holds && key === HOLD_COLUMN) continue;
      // Round LM-C334: steps of seconds whose start and end are written to the second are further than that from their "durationMs".
      if (work && saysStepLength(traces, key)) continue;
      const coded = persons && key === "org:resource" ? null : codedColumn(traces, key);
      if (!coded) {
        if (key !== "org:resource" && saysTime((position) => cellAt(traces[caseOf[position]].events[at[position]], key), isPrice(key))) continue;
        const lacking = key === "org:resource" ? persons : null;
        if (!lacking) count("event", key, (position) => cellAt(traces[caseOf[position]].events[at[position]], key));
        yield* byRange("event", key, (position) => cellAt(traces[caseOf[position]].events[at[position]], key) || (lacking && people[lacking[position]]));
        continue;
      }
      const { codes, texts } = coded;
      const textAt = (position: number) => { const code = codes[starts[caseOf[position]] + at[position]]; return code ? texts[code - 1] : null; };
      if (key !== "org:resource" && texts.length && !Number.isNaN(numberOrClock(texts[0].trim())) && saysTime(textAt, isPrice(key))) continue;
      count("event", key, textAt);
      if (key !== "org:resource" && !NOT_COMPARED.has(key) && texts.length > MOST_NUMBERS && NUMBER.test(texts[0].trim())) { yield* byRange("event", key, textAt); continue; }
      yield* take("event", key, () => {
        const known = new Uint8Array(texts.length + 1);
        for (let position = 0; position < size; position++) {
          const code = codes[starts[caseOf[position]] + at[position]];
          if (code && !known[code]) { if (named.length === PATH_VALUES) return false; known[code] = named.push(texts[code - 1]); }
          values[position] = known[code]; counts[known[code]]++;
        }
        return true;
      });
    }
    const caseKeys = new Set<string>();
    let before = -1;
    for (const index of caseOf) if (index !== before) { before = index; for (const key in traces[index].attributes) caseKeys.add(key); }
    for (const key of caseKeys) {
      const textAt = (position: number) => traces[caseOf[position]].attributes?.[key];
      count("case", key, textAt);
      yield* byRange("case", key, textAt);
    }
  };
  /**
   * Round LM-C158: the range each of a column's numbers is in; empty where they number the cases, null for a column of texts
   * or of a few numbers, or one whose numbers are names (of machines, people, rooms). "age “62”: “Seen by doctor” typically
   * takes 37 minutes, its other times 45" was chance: of 95 ages one is far from the others, and whether the old take longer
   * was not asked.
   */
  const rangesOf = function* (key: string, textAt: (position: number) => string | null | undefined): Slices<ReadonlyMap<string, { label: string; value: string }> | null> {
    if (NUMBERS_NAME.test(columnWords(key)) || personNamed(key) || subjectNamed(key)) return null;
    const caseOf = cases.all(), texts = new Map<string, number>();
    let before = -1, last: string | null | undefined, held = 0;
    for (let position = 0; position < caseOf.length; position++) {
      // Round PK: 190,000 order numbers held the page for 0.6 s.
      if (position % 16_384 === 16_383) yield;
      const text = textAt(position);
      // Once a case, unless it changes there.
      if (caseOf[position] === before && text === last) continue;
      before = caseOf[position]; last = text;
      if (!text) continue;
      const count = texts.get(text);
      if (count === undefined && !NUMBER.test(text.trim())) return null;
      texts.set(text, (count ?? 0) + 1); held++;
    }
    if (texts.size <= MOST_NUMBERS) return null;
    yield;
    const numbers = [...texts].map(([text, count]): [number, number] => [Number(text), count]).sort((a, b) => a[0] - b[0]), whole = numbers.every(([value]) => Number.isInteger(value));
    if (whole && !amountKind(key) && (texts.size >= EVERY_CASE * held && !readsAsMeasure(key, numbers.map(([value]) => value)) || writtenAsCodes(key, [...texts.keys()].map((text) => text.trim())) || numbersOfThings(key, numbers.map(([value]) => value)))) return new Map();
    yield;
    const bands = numberBandsOf(numbers), named = bands.map((band, at) => ({ label: bandLabel(band, whole, at === 0, at === bands.length - 1), value: `${band.min}..${band.max}` }));
    yield;
    return new Map([...texts.keys()].map((text) => { const at = bands.findIndex(({ max }) => Number(text) <= max); return [text, named[at < 0 ? named.length - 1 : at]]; }));
  };
  let gathered = 0;
  /** What the candidate is a value of; a step taken before (or not) is a column of its own. */
  const columnOf = (candidate: Candidate) => candidate.kind === "step" ? `step\u0000${candidate.step}` : candidate.column ?? `${candidate.level}\u0000${candidate.name}`;
  const told = (candidate: Candidate) => candidate.kind !== "value" || !saysNothing(candidate.value) && (columnValues.get(columnOf(candidate))?.size ?? 0) <= PATH_VALUES;
  /** Round LM-C78: the findings that only stand in for another column's value (stand-ins.ts). */
  const standInsOf = function* <F extends { column: string; value: string }>(found: readonly F[], waits: Float64Array): Slices<Set<F>> {
    const stride = Math.ceil(waits.length / STANDING_TIMES), columns = new Map<string, { values: Int32Array; places: Map<string, number> }>();
    for (const { column } of found) if (!columns.has(column)) columns.set(column, { values: new Int32Array(Math.ceil(waits.length / stride)).fill(-1), places: new Map() });
    for (const candidate of candidates) {
      const read = columns.get(columnOf(candidate));
      if (!read) continue;
      const place = read.places.size;
      read.places.set(candidate.value, place);
      // Cases without the step are the step's other value.
      if (candidate.kind === "step") read.values.fill(1);
      for (const position of candidate.members.all()) if (position % stride === 0) read.values[position / stride] = place;
      yield;
    }
    return yield* standIns(found, stride > 1 ? waits.filter((_, index) => index % stride === 0) : waits, ({ column, value }) => { const { values, places } = columns.get(column)!; return { column, values, value: places.get(value)! }; });
  };
  /** Round LM-C78: the steps and values there are to look at (chance.ts). */
  const lookedSlices = function* (): Slices<number> { yield* gatherSlices(); let count = 0; for (const candidate of candidates) if (comparable(times.length, candidate.members.length) && told(candidate)) count++; return count; };
  const finishSlices = function* (traces: readonly Trace[], limit: number, ofAll?: number): Slices<PathWaitReason[]> {
    const among = ofAll ?? (yield* lookedSlices());
    if (times.length < 2 * DURATION_CASES) return [];
    const own = times.all(), caseOf = cases.all();
    // Round LM-C204: whoever is given the large orders is not slow, nor quick who gets the small ones: held against each other are the times at the same count.
    const pace = counted.length ? paceOf(own, counted) : null, waits = pace ? atUsual(own, pace) : own, paced = pace && counted.find(({ sizes }) => sizes === pace.sizes)!;
    yield;
    const timesOf = (positions: Int32Array, times = new Float64Array(positions.length)) => { for (let at = 0; at < positions.length; at++) times[at] = waits[positions[at]]; return times; };
    const sorted = (positions: Int32Array) => inOrder(timesOf(positions));
    // Round NQ: those of one candidate after another go into the same space (see `roomFor`, sorted.ts).
    const all = ascending(waits), room = new Float64Array(waits.length);
    type Found = Omit<PathWaitReason, "ids"> & { members: Int32Array; column: string };
    const found: Found[] = [];
    for (const candidate of candidates) {
      yield;
      if (!comparable(waits.length, candidate.members.length) || !told(candidate) || paced && candidate.name === paced.label && candidate.level === paced.level) continue;
      const members = candidate.members.all();
      // Round NA: put in order only once they are known to lie apart.
      const part = timesOf(members, room.subarray(0, members.length)), compared = apart(all, part, among) ? compareMedians(all, inOrder(part), least, false) : null;
      if (compared) found.push({ kind: candidate.kind, step: candidate.step, name: candidate.name, value: candidate.value, ...(candidate.level ? { level: candidate.level } : {}), label: candidate.label, short: candidate.short,
        times: compared.cases, median: compared.median, others: compared.others, othersMedian: compared.othersMedian, members, column: columnOf(candidate) });
    }
    const gap = (item: Found) => item.median - item.othersMedian;
    // The time a finding accounts for: its gap over the smaller side (a resource on 42 of 17,228 times
    // with a gap of four days tells less than a step on 929 with three); of two sides alike the rarer leads.
    const weight = (item: Found) => Math.abs(gap(item)) * Math.min(item.times, item.others);
    const byWeight = (a: Found, b: Found) => weight(b) - weight(a) || a.times - b.times || (a.label < b.label ? -1 : 1);
    // The weightiest few are told apart widest gap first: the cause has the widest (Risk approvals at 2.2d, not
    // Finance ones at 5.0h, which look quick only beside them), and its echoes are then left out.
    // Round LM-C205: nor is a fee the reason where the words it is paid for are.
    const priced = found.map((item) => ({ item, key: item.name, level: item.level ?? "case" as const, median: item.median, othersMedian: item.othersMedian })), causes = withoutPrices(traces, priced, null, ({ item }) => item.kind, paced ? { key: paced.label, level: paced.level } : null).map(({ item }) => item);
    const heaviest = causes.sort(byWeight).slice(0, 2 * SHORTLIST), standing = yield* standInsOf(heaviest, waits);
    const shortlist = heaviest.filter((item) => !standing.has(item)).slice(0, SHORTLIST).sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)) || byWeight(a, b));
    const kept: Found[] = [];
    const marks = new Uint8Array(waits.length);
    // Round LM-C29: every time's position in wait order, found once: the times left once a lead's are set aside
    // are read off it in order instead of sorted again for each pair (6.8 s -> on a million step times).
    let order: Int32Array | null = null;
    const restOf = () => {
      order ??= orderOf(waits);
      const rest = new Float64Array(waits.length);
      let size = 0;
      for (const position of order) if (!marks[position]) rest[size++] = waits[position];
      return rest.subarray(0, size);
    };
    // Round LM-C77: a machine twice as slow at every quantity was left out as an echo once half the times were set
    // aside: too few were left to tell it apart, though its gap was as wide as before.
    const gapStays = (item: Found, rest: Float64Array, part: Float64Array) => {
      if (part.length < 2 * DURATION_CASES || rest.length - part.length < 2 * DURATION_CASES) return false;
      const left = compareMedians(rest, part, least, false), before = item.median / item.othersMedian;
      return left !== null && Number.isFinite(before) && before > 0 && Math.log(left.median / left.othersMedian) / Math.log(before) >= GAP_STAYS;
    };
    for (const item of shortlist) {
      let echo = false;
      for (const lead of kept) {
        yield;
        marks.fill(0);
        for (const position of lead.members) marks[position] = 1;
        let shared = 0;
        for (const position of item.members) shared += marks[position];
        if (Math.sign(gap(item)) === Math.sign(gap(lead)) && shared >= SAME_TIMES * Math.max(item.members.length, lead.members.length)) {
          (lead.also ??= []).push(item.short); echo = true; break;
        }
        // Still apart, the same way, once the lead's times are set aside?
        const rest = restOf();
        const part = sorted(item.members.filter((position) => !marks[position]));
        const again = apart(rest, part) ? compareMedians(rest, part, least, false) : null;
        if (again ? Math.sign(again.median - again.othersMedian) !== Math.sign(gap(item)) : !gapStays(item, rest, part)) { echo = true; break; }
      }
      if (!echo) kept.push(item);
    }
    const idsOf = (members: Int32Array) => [...new Set(Array.from(members, (position) => traces[caseOf[position]].case_id))];
    const reasons: PathWaitReason[] = kept.sort(byWeight).slice(0, limit)
      .sort((a, b) => Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || weight(b) - weight(a))
      .map(({ members, column: _column, ...item }) => ({ ...item, ...(pace ? { same: { of: pace.of, usual: pace.usual } } : {}), ids: item.kind === "value" ? idsOf(members) : [] }));
    return pace ? [paceReason(pace, paced!.level, own, idsOf), ...reasons].slice(0, limit) : reasons;
  };
  /** Round LM-C204: a step's pace as a finding of the times with a larger count: "Anzahl Teile of 3 or more". */
  const paceReason = ({ of, each, besides, usual, sizes }: PaceFound, level: "case" | "event", own: Float64Array, idsOf: (members: Int32Array) => string[]): PathWaitReason => {
    const known = sizes.filter((size) => size > 0), least = known.reduce((low, size) => Math.min(low, size), Infinity), cut = usual > least ? usual : known.reduce((low, size) => size > least ? Math.min(low, size) : low, Infinity);
    const large = numbersOf(Int32Array, sizes.length, (_, position) => position).filter((position) => sizes[position] >= cut), small = numbersOf(Int32Array, sizes.length, (_, position) => position).filter((position) => sizes[position] > 0 && sizes[position] < cut);
    const middle = (positions: Int32Array) => middleOf(ascending(numbersOf(Float64Array, positions, (position) => own[position])));
    const short = `${columnWords(of)} ${bandWords(fromWords(cut))}`;
    return { kind: "value", step: -1, name: of, value: `${cut}..${known.reduce((high, size) => Math.max(high, size), cut)}`, level, label: level === "case" ? short : `${short} on “${subject}”`, short, times: large.length, median: middle(large), others: small.length, othersMedian: middle(small), ids: idsOf(large), pace: { of, each, besides, usual } };
  };
  return { time, lookedSlices, finishSlices };
}

/**
 * The earlier steps after which the path `from` -> `to` (directly, in each
 * case's order of events with a time) takes notably longer or shorter, and
 * the values of the path's first step (who did it, a team, a channel) or of
 * its case that do: the same test as the stand-outs of the Event log (Mood's
 * test, medians 10 % and leastGap apart), the most time apart first (the
 * gap over the smaller side's times), longer before shorter. One that
 * differs only through one named before it is left out (Web orders look
 * quick only beside slow Partner ones); one through nearly the same times is
 * named in its line.
 */
export function pathWaitReasons(traces: readonly Trace[], activities: readonly string[], from: number, to: number, measure: SpanMeasure = calendar, limit = 3): PathWaitReason[] {
  return wholly(pathWaitReasonSlices(traces, activities, from, to, measure, limit));
}

/** Round MM: `pathWaitReasons` in slices (see slices.ts), for a click on a big log and for Timing's workbook. */
export function* pathWaitReasonSlices(traces: readonly Trace[], activities: readonly string[], from: number, to: number, measure: SpanMeasure = calendar, limit = 3): Slices<PathWaitReason[]> {
  const collector = reasonCollector(traces, activities, activities[from] ?? `step ${from + 1}`, new Set([from, to]));
  const seen = new Map<number, number>();
  /** The last event of each step taken before, in the current case. */
  const last = new Map<number, TraceEvent>();
  let mark = 0;
  const earlier = function* (): Generator<[number, TraceEvent | undefined]> { for (const [step, when] of seen) if (when === mark) yield [step, last.get(step)]; };
  const visit = (trace: Trace, caseIndex: number) => {
    const events = trace.events;
    if (events.length < 2) return;
    const at = eventTimes(trace);
    mark++;
    let previous = -1;
    for (let index = 0; index < events.length; index++) {
      if (Number.isNaN(at[index])) continue;
      if (previous >= 0 && events[previous].activity === from && events[index].activity === to && at[index] >= at[previous]) {
        const wait = measure === calendar ? (at[index] - at[previous]) / 1000 : measure(at[previous], at[index]);
        // The steps the case took before this path's first step (not the path's own two steps).
        collector.time(wait, caseIndex, trace, earlier(), previous);
      }
      // The step before `previous` is now behind the path's first step: count it as taken before.
      if (previous >= 0) { seen.set(events[previous].activity, mark); last.set(events[previous].activity, events[previous]); }
      previous = index;
    }
  };
  yield* inChunks(traces.length, (first, end) => { for (let caseIndex = first; caseIndex < end; caseIndex++) visit(traces[caseIndex], caseIndex); });
  return yield* collector.finishSlices(traces, limit);
}

/**
 * The steps of a case done by a time, each with its last event before it: `instances` lie in the order they ended, so
 * round NA goes on from the step asked about before. The step itself, where it took no time, is among them: no step is
 * told to depend on itself.
 */
function stepsDone(trace: Trace, instances: readonly StepInstance[]): (time: number) => ReadonlyMap<number, TraceEvent> {
  const done = new Map<number, TraceEvent>();
  let reached = 0;
  return (time) => {
    if (reached > 0 && instances[reached - 1].end > time) { done.clear(); reached = 0; }
    for (; reached < instances.length && instances[reached].end <= time; reached++) done.set(instances[reached].activity, trace.events[instances[reached].event]);
    return done;
  };
}

/**
 * Round LM-C27: on a log with step starts (a start column, or start and
 * complete events), what a step's own duration depends on: the steps the
 * case finished before it began, who did it and what it carried, and the
 * case's columns ("Resource “Clerk 4”: typically 2.0h (60 times), otherwise
 * 25m"). Steps without a recorded start are not counted.
 */
export function stepDurationReasons(traces: readonly Trace[], activities: readonly string[], step: number, source: StartSource, measure: SpanMeasure = calendar, limit = 3): PathWaitReason[] {
  return wholly(stepDurationReasonSlices(traces, activities, step, source, measure, limit));
}

/** Round MM: `stepDurationReasons` in slices. */
export function* stepDurationReasonSlices(traces: readonly Trace[], activities: readonly string[], step: number, source: StartSource, measure: SpanMeasure = calendar, limit = 3): Slices<PathWaitReason[]> {
  const collector = reasonCollector(traces, activities, activities[step] ?? `step ${step + 1}`, new Set([step]), true);
  const visit = (trace: Trace, caseIndex: number) => {
    if (!trace.events.some((event) => event.activity === step)) return;
    const instances = caseSteps(trace, source), earlier = stepsDone(trace, instances);
    for (const instance of instances) {
      if (instance.activity !== step || instance.startEvent === undefined) continue;
      collector.time(measure(instance.start, instance.end), caseIndex, trace, earlier(instance.start), instance.event, trace.events[instance.startEvent]);
    }
  };
  yield* inChunks(traces.length, (first, end) => { for (let caseIndex = first; caseIndex < end; caseIndex++) visit(traces[caseIndex], caseIndex); });
  return yield* collector.finishSlices(traces, limit);
}

/** Round LM-C29: a value with which a step's own duration stands out, for the Event log's stand-outs. */
export interface StepDurationStandOut {
  step: number; reason: PathWaitReason;
  /** Round LM-C77: the other steps that take longer (shorter) with the value too, the most time first: an order's quantity makes every step longer, which is one finding. */
  too?: { step: number; reason: PathWaitReason }[];
  /** Round LM-C143: the hours or days at which it does, where whoever it is with (or the only other one) is as quick as the others at any other time (week-times.ts). */
  when?: WeekFinding & { kind: "work" };
  /** Round LM-C167: the step's time with the other numbers of the column, where it goes up or down with them. */
  numbers?: readonly OtherNumber<StepDurationStandOut>[];
}

/**
 * Round LM-C29: on a log with step starts, the values with which a step
 * itself takes notably longer or shorter, over every step at once ("Repair
 * (Complex)" with Resource “SolverC3” 44 minutes against 15): what Timing's
 * Why? and the Process map's activity card say for one step, gathered for the
 * Event log. Each case's steps are read once; the values that account for the
 * most time come first (the gap over the smaller side's times), one per
 * column and step. Steps after another step are left to the step's Why?: a
 * case's history is no value to keep.
 */
export function stepDurationStandOuts(traces: readonly Trace[], activities: readonly string[], source: StartSource, measure: SpanMeasure = calendar, limit = 5): StepDurationStandOut[] {
  return wholly(stepDurationStandOutSlices(traces, activities, source, measure, limit));
}

/** Round LM-C77: "“Pack”, “Turn” and “Weld”", of many the first few. */
export function stepsTooWords(steps: readonly number[], activities: readonly string[], most = 5): string {
  const names = steps.slice(0, steps.length > most + 1 ? most : steps.length).map((step) => `“${activities[step] ?? `step ${step + 1}`}”`), more = steps.length - names.length;
  return more ? `${names.join(", ")} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** Round LM-C232: 14 minutes where the others take 12 is no news of a person, however sure it is in a large log. */
const NOTABLY = 1.25;
/** Round LM-C146: of the steps' stand-outs, those with whom a step itself takes longer than with the others who do it. */
export const slowWorkers = (items: readonly StepDurationStandOut[]): StepDurationStandOut[] => items.filter(({ reason }) => reason.kind === "value" && reason.level === "event" && reason.name === "org:resource" && reason.median >= NOTABLY * reason.othersMedian);
/** "“Operation” typically takes longer with Dr. Falk (1.5 hours) than with the others who do it (42 minutes).", or with a value of a column. */
export const slowWorkSentence = ({ step, reason, too, numbers }: StepDurationStandOut, activities: readonly string[], duration: (seconds: number) => string): (string | { b: string })[] => {
  if (reason.pace) return paceSentence({ step, reason, too }, activities, duration);
  const person = reason.level === "event" && reason.name === "org:resource";
  return [`“${activities[step] ?? `step ${step + 1}`}” typically takes ${reason.median > reason.othersMedian ? "longer" : "less time"} with `, { b: person ? reason.value : reason.short }, ` (${duration(reason.median)}) than ${person ? "with the others who do it" : "otherwise"} (${duration(reason.othersMedian)})${reason.same ? sameWords(reason.same) : ""}${too?.length ? `; so ${too.length === 1 ? "does" : "do"} ${stepsTooWords(too.map((other) => other.step), activities)}` : ""}${numbers ? `; ${otherNumbersWords(numbers, duration)}` : ""}.`];
};

/** Round LM-C204: "“Lackieren” takes about 42 minutes for each of the Anzahl Teile, “Spachteln” 30 minutes and “Demontage” 12 minutes." */
export function paceSentence({ step, reason, too }: Pick<StepDurationStandOut, "step" | "reason" | "too">, activities: readonly string[], duration: (seconds: number) => string): (string | { b: string })[] {
  const others = otherPaces(reason.pace!, too, activities, duration), own = paceWords(reason.pace!, duration);
  return [{ b: `“${activities[step] ?? `step ${step + 1}`}”` }, ` takes about ${own}${own.endsWith(" besides") && others ? others.replace(/^,| and/u, ";") : others}.`];
}
/** The other steps that take their time by the same column: ", “Spachteln” 30 minutes and “Demontage” 12 minutes", of many the first few. */
function otherPaces(first: Pace, too: StepDurationStandOut["too"], activities: readonly string[], duration: (seconds: number) => string): string {
  const parts = (too ?? []).flatMap(({ step, reason }) => reason.pace ? [`“${activities[step] ?? `step ${step + 1}`}” ${duration(reason.pace.each * scaleOf(first))}`] : []), told = parts.slice(0, parts.length > PACES + 1 ? PACES : parts.length), more = parts.length - told.length;
  if (!told.length) return "";
  return more ? `, ${told.join(", ")} and ${more} more` : told.length > 1 ? `, ${told.slice(0, -1).join(", ")} and ${told[told.length - 1]}` : ` and ${told[0]}`;
}
/** Further steps told with their paces. */
const PACES = 3;

/** Round LM-C77: the steps' stand-outs as a sheet, a row for each step (times in hours). */
export function stepDurationStandOutTable(items: readonly StepDurationStandOut[], activities: readonly string[]): SheetTable {
  // Round LM-C204: what a step takes by the piece, or at which count the times are held against each other.
  const noted = items.some(({ reason }) => reason.pace || reason.same), noteOf = ({ pace, same }: PathWaitReason) => pace ? `about ${paceWords(pace, longDuration)}` : same ? sameWords(same).replace(/^, /u, "") : "";
  return {
    name: "Longer or shorter steps",
    columns: [
      { header: "Value" }, { header: "Step" }, { header: "Times with it", kind: "count" }, { header: "Their median time (hours)", kind: "hours" },
      { header: "Other times", kind: "count" }, { header: "Their median time (hours)", kind: "hours" }, { header: "Longer or shorter" }, ...(noted ? [{ header: "Note" }] : []),
    ],
    rows: withNumbers(items).flatMap((item) => [item, ...item.too ?? []]).map(({ step, reason }) => [reason.also ? `${reason.short} (also ${reason.also.join(", ")})` : reason.short, activities[step] ?? `step ${step + 1}`,
      reason.times, reason.median / 3600, reason.others, reason.othersMedian / 3600, reason.median > reason.othersMedian ? "longer" : "shorter", ...(noted ? [noteOf(reason)] : [])]),
  };
}

/** Round LM-C33: `stepDurationStandOuts` in slices (see slices.ts). Round LM-C336: `span` gives another time (seconds, NaN for none) for the nth step of a case, such as how long it lay before its start. */
export function* stepDurationStandOutSlices(traces: readonly Trace[], activities: readonly string[], source: StartSource, measure: SpanMeasure = calendar, limit = 5, span?: (caseIndex: number, nth: number) => number): Slices<StepDurationStandOut[]> {
  const collectors = new Map<number, ReturnType<typeof reasonCollector>>();
  yield* unevenColumnSlices(traces);
  yield* inChunks(traces.length, (from, to) => {
    for (let caseIndex = from; caseIndex < to; caseIndex++) {
    const trace = traces[caseIndex];
    const instances = caseSteps(trace, source), earlier = stepsDone(trace, instances);
    for (let nth = 0; nth < instances.length; nth++) {
      const instance = instances[nth];
      if (instance.startEvent === undefined) continue;
      let collector = collectors.get(instance.activity);
      if (!collector) collectors.set(instance.activity, collector = reasonCollector(traces, activities, activities[instance.activity] ?? `step ${instance.activity + 1}`, new Set([instance.activity]), true));
      collector.time(span ? span(caseIndex, nth) : measure(instance.start, instance.end), caseIndex, trace, earlier(instance.start), instance.event, trace.events[instance.startEvent]);
    }
  } });
  const found: StepDurationStandOut[] = [];
  let looked = 0;
  for (const collector of collectors.values()) looked += yield* collector.lookedSlices();
  for (const [step, collector] of collectors) {
    yield;
    for (const reason of yield* collector.finishSlices(traces, SHORTLIST, looked)) if (reason.kind === "value" && reason.ids.length && !cutShort(reason.name, reason.value, reason.median, reason.othersMedian)) found.push({ step, reason });
  }
  const weight = ({ reason }: StepDurationStandOut) => Math.abs(reason.median - reason.othersMedian) * Math.min(reason.times, reason.others);
  const told = new Map<string, StepDurationStandOut>();
  for (const item of found.sort((a, b) => weight(b) - weight(a) || a.step - b.step)) {
    const { reason } = item, id = [reason.level, reason.name, reason.pace ? "pace" : reason.value, reason.median > reason.othersMedian].join("\u0000"), lead = told.get(id);
    if (lead) (lead.too ??= []).push(item); else told.set(id, item);
  }
  // The heaviest value of each column before a second one: that small orders are quick says no more than that large ones are slow.
  const lines = numbersInOrder([...told.values()], ({ step, reason }) => ({ place: [reason.level, reason.name, step].join("\u0000"), value: reason.value, label: bareNumber(reason.short.slice(columnWords(reason.name).length)), median: reason.median, ...(reason.value.includes("..") ? { from: Number(reason.value.split("..")[0]) } : {}) }));
  const place = new Map<string, number>(), order = new Map(lines.map((item) => {
    const column = `${item.reason.level}\u0000${item.reason.name}`, at = place.get(column) ?? 0;
    place.set(column, at + 1);
    return [item, at];
  }));
  return [...lines].sort((a, b) => order.get(a)! - order.get(b)!).slice(0, limit)
    .sort((a, b) => Number(b.reason.median > b.reason.othersMedian) - Number(a.reason.median > a.reason.othersMedian) || weight(b) - weight(a));
}

/**
 * Round LM-C27: on a log with step starts, what the wait from the end of
 * `from` to the start of the step after it, `to`, depends on (the Timing
 * view's waits there run end to start): the steps before `from`, who did
 * `from` and its columns, and the case's columns.
 */
export function startWaitReasons(traces: readonly Trace[], activities: readonly string[], from: number, to: number, source: StartSource, measure: SpanMeasure = calendar, limit = 3): PathWaitReason[] {
  return wholly(startWaitReasonSlices(traces, activities, from, to, source, measure, limit));
}

/** Round MM: `startWaitReasons` in slices. */
export function* startWaitReasonSlices(traces: readonly Trace[], activities: readonly string[], from: number, to: number, source: StartSource, measure: SpanMeasure = calendar, limit = 3): Slices<PathWaitReason[]> {
  const collector = reasonCollector(traces, activities, activities[from] ?? `step ${from + 1}`, new Set([from, to]));
  const visit = (trace: Trace, caseIndex: number) => {
    const instances = caseSteps(trace, source);
    const earlier = new Map<number, TraceEvent>();
    for (let index = 1; index < instances.length; index++) {
      const previous = instances[index - 1], next = instances[index];
      if (index >= 2) earlier.set(instances[index - 2].activity, trace.events[instances[index - 2].event]);
      if (previous.activity !== from || next.activity !== to) continue;
      collector.time(next.start > previous.end ? measure(previous.end, next.start) : 0, caseIndex, trace, earlier, previous.event, previous.startEvent === undefined ? undefined : trace.events[previous.startEvent]);
    }
  };
  yield* inChunks(traces.length, (first, end) => { for (let caseIndex = first; caseIndex < end; caseIndex++) visit(traces[caseIndex], caseIndex); });
  return yield* collector.finishSlices(traces, limit);
}

/** How the cases ending (starting) at a step most cases go on from (come to from another) end. */
export interface StepEnding {
  /** Cases that stop at the step long before the log ends. */
  stopped: number;
  /** Cases probably still running when the log ends (already running when it begins). */
  open: number;
}

/**
 * Round LM-C25: of the cases ending at `step`, how many stop early and how
 * many were probably still running at the log's end (`caseEndings`' ids
 * counted by the case's last step); the start side counts those already
 * running at the log's start.
 */
export function stepEnding(traces: readonly Trace[], step: number, end: boolean, endings: { open: { end: { ids: string[] } | null; start: { ids: string[] } | null } | null; stopped: { ids: string[] } | null } | null): StepEnding | null {
  if (!endings) return null;
  const stopped = new Set(end ? endings.stopped?.ids ?? [] : []);
  const open = new Set((end ? endings.open?.end?.ids : endings.open?.start?.ids) ?? []);
  if (!stopped.size && !open.size) return { stopped: 0, open: 0 };
  let stoppedHere = 0, openHere = 0;
  for (const trace of traces) {
    const isStopped = stopped.has(trace.case_id), isOpen = open.has(trace.case_id);
    if (!isStopped && !isOpen) continue;
    const at = eventTimes(trace);
    let edge = -1, time = end ? -Infinity : Infinity;
    for (let index = 0; index < at.length; index++) {
      if (Number.isNaN(at[index])) continue;
      if (end ? at[index] >= time : at[index] < time) { time = at[index]; edge = index; }
    }
    if (edge < 0 || trace.events[edge].activity !== step) continue;
    if (isStopped) stoppedHere++; else openHere++;
  }
  return { stopped: stoppedHere, open: openHere };
}
