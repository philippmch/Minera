// Round LM-C250: when nobody did a step for some time, and cases waited for it.
//
// A web shop's refunds of 250 or more are approved by one person, who was away for three weeks in August. What the app
// said was that cases of 250 or more started in July and August took 4.4 days longer, by the wait for "Refund approved":
// true, and it left the reader to find out why. Looked for here are the working days in a row on which a step was not
// done though it was due many times over by its usual pace, while the rest of the log went on and cases waited: of all
// cases, and of those with one value of a column (the one warehouse whose scales were broken). Who does the step alone
// is named, and whether they did anything else meanwhile.
//
// Round LM-C251: nor was it said of a step that had not been done again when the log ends (nobody has inspected anything in
// one district for a month, no citizen was told of a repair since the 14th), which is the one that can still be helped.
//
// Round LM-C255: a bank's credit checks, made by a system some fifteen times a day, stood still from a Monday morning to a
// Thursday: two whole days, too few for a pause of a step anyone might do now and then, and what was said instead is that
// they were not done "With branch “Essen” … between 8 May and 15 May", where by chance none had come on the days before.
//
// Round SS: nor was it said of one of many: an adjuster of eighteen is on holiday for three weeks and the claims in those hands lie, one lathe of four is out of
// order for five days and its orders wait. All others go on, so no step stands still, and no value a case has from its start tells these cases apart.
import type { SpanMeasure } from "./attribute-breakdown";
import { calendarSeconds } from "./calendar-seconds";
import { kindColumns, NO_VALUE } from "./case-columns";
import { dueAmong } from "./chance";
import { beginTogether, caseSpanSlices, dayWords } from "./case-groups";
import type { ComparisonText } from "./compare";
import { clockDay, clockOffset, UTC_CLOCK, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { stepMeansSlices, type StepMeans } from "./step-means";
import { middleOf } from "./timing-overview";
import { whoLeftSlices } from "./who-left";

export interface Standstill {
  step: number;
  /** Round LM-C252: the step's name where none of the cases a filter keeps has come to it (`step` is -1 then). */
  name?: string;
  /** The value whose cases it is told of ("warehouse “Leipzig”"); absent for all. */
  where?: string;
  /** The last time it was done before, and the first time after (ms); with `still` it has not been done since, and `next` is the log's end. */
  last: number; next: number; still?: true;
  /** Who does it (nearly) alone, as the log writes the name, and whether they did nothing else in the log meanwhile. */
  by?: { name: string; always: boolean; away: boolean };
  /**
   * Round SS: the one person (no `label`) or machine that did not do it, while the others did. `away`: that person did nothing else in the log either.
   * `also`: other steps whose cases waited for the same one in these days.
   */
  whose?: { label?: string; value: string; away?: true; also?: readonly { step: number; cases: number }[]; /** Round TF: that person does nothing any more (who-left.ts): who went on with most of the cases, by how many they were shared, and how many still wait. */ left?: { /** Round TH: how many left together, where `value` names several. */ people?: number; by?: string; /** Round TG: the two who shared them. */ and?: string; others: number; waiting: number; /** But for a step or two. */ hardly?: true; /** The step that cases still begin with in that name. */ begins?: number } };
  /** How long the cases that came to it meanwhile typically waited, or have waited so far, and all others. */
  waited: number; usual: number;
  /** Those cases, by their places in the log, and how long each waited. */
  ids: Int32Array; waits: Float64Array;
}

const DAY = 86_400_000;
/** Times a step is done, cases that must have waited, and findings told, at most. */
const FEWEST = 60, WAITED = 10, TOLD = 2, MOST_STEPS = 200, MOST_COLUMNS = 20;
/** Working days of its own a step rests at least, how many times it was due then, and how many times as long as nearly all (this share) of its other pauses. */
const DAYS = 4, DUE = 8, LONGER = 2.5, NEARLY = 0.98;
/** Round LM-C255: a step done many times a day needs fewer days for it: these, on which it was due so many times, where it never rested for more than half as long. */
const SHORT_DAYS = 2, SURELY_DUE = 24;
/** Round LM-C255: what one value's cases did not get was done for the others meanwhile, where it was due for them so many times. */
const DUE_FOR_OTHERS = 5;
/** Round SS: persons and machines told of at most, and the share of the others' cases that may lie as long in these days: else it is the step that lags. */
const PARTS_TOLD = 3, OTHERS_LIE = 0.4;
/** A weekday with this share of the step's busiest one is a day it is done on; what the other steps must have kept of their pace meanwhile; how much longer the cases wait than usually. */
const DONE_ON = 0.15, GOES_ON = 0.5, FAR = 2;
/** Its cases must also have waited so much longer than those that came to it shortly before and after: so many times as long as it rested, and this many cases. */
const BESIDE = 3, SEEN = 5;
/** Of the time it rested its cases must typically have waited this share: those that come evenly to a step nobody does wait half of it, and where they waited less, few came. */
const THROUGH = 1 / 3;
/** Of the cases at a step this many must otherwise go on to the one that stands still: else it is not known what they wait for. */
const GO_THERE = 0.6;
/**
 * Round LM-C252: only invoices for goods wait for a "Goods receipt posted", not half of all: where this share of the cases at a step
 * go on to it, a column tells which (or an amount from which on), if this many of them go the way that most with the same value go, and it is known of so many.
 */
const SOME_GO_THERE = 0.1, TOLD_BY = 0.85, OF_KIND = 20;
/** Of the times a step took, this share is over within what counts as its own time at the end of the log. */
const NEARLY_ALWAYS = 0.95;
/** What has not been done for more than this part of the days before is no longer done, and nobody waits for it. */
const LATELY = 0.5;
/** The step is one person's from this share on. */
const ALONE = 0.95;
/** The same pause of all is not told again of one value, nor of a step before or after it: nearly the same days. */
const SAME = 0.6;

const weekday = (day: number) => ((day + 3) % 7 + 7) % 7;

/** `sinceOf`: round PD: asked for the running cases and again for the cases' ends. */
const everyOf = sharedSlices<Found[]>(), sinceOf = sharedSlices<Found[]>(), standstillsOf = sharedSlices<Standstill[]>();
export const standstillSlices = ({ table }: Pick<LogCases, "table">, clock: LogClock, measure: SpanMeasure): Slices<Standstill[]> => standstillsOf(table, [clock, measure], () => toldSlices(table, clock, measure));

function* toldSlices(table: LogCases["table"], clock: LogClock, measure: SpanMeasure): Slices<Standstill[]> { return mostOf(yield* everyOf(table, [clock, measure], () => foundSlices(table, clock, measure))); }

/**
 * Round LM-C252: of the cases a filter keeps, those of the log as opened that wait or waited: whether nobody did a step can only be seen in all
 * cases, and with the one plant whose goods receipts rest filtered for nothing was said of them. What sets all of the cases kept apart, or
 * is said of each of them, is known to whoever set the filter.
 */
export function* standstillsKeptSlices(whole: LogCases["table"], kept: LogCases["table"], clock: LogClock, measure: SpanMeasure): Slices<Standstill[]> {
  const all = yield* everyOf(whole, [clock, measure], () => foundSlices(whole, clock, measure)), size = kept.ids.length;
  if (!all.length || !size) return [];
  const places = new Map<string, number>(), here = new Int32Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) places.set(kept.ids[index], index); });
  yield* inChunks(whole.ids.length, (from, to) => { for (let index = from; index < to; index++) { const place = places.get(whole.ids[index]); if (place !== undefined) here[place] = index; } });
  // Round TH: kept because they lay when a team closed: that its people did nothing any more is no news of them.
  const asked = all.filter(({ ids, whose }) => whose?.left && ids.length >= size && ids.reduce((sum, index) => sum + Number(places.has(whole.ids[index])), 0) === size);
  return mostOf(all.flatMap((item) => {
    if (item.whose?.left && asked.some((other) => together(other, item))) return [];
    const at = Array.from(item.ids.keys()).filter((place) => places.has(whole.ids[item.ids[place]]));
    if (at.length < WAITED || at.length === size) return [];
    const waits = Float64Array.from(at, (place) => item.waits[place]), waited = middleOf(inOrder(Float64Array.from(waits))), step = kept.names.indexOf(whole.names[item.step]);
    const { where, among, ...rest } = item, apart = among && here.some((index) => index < 0 || !among(index));
    return waited >= FAR * item.usual ? [{ ...rest, ...(apart ? { where } : {}), step, ...(step < 0 ? { name: whole.names[item.step] } : {}), waited, waits, ids: Int32Array.from(at, (place) => places.get(whole.ids[item.ids[place]])!), weight: at.length * (waited - item.usual) }] : [];
  }).sort((a, b) => b.weight - a.weight));
}

/** The weightiest, without those that say the same. */
function mostOf(all: readonly Found[]): Standstill[] {
  const told: Standstill[] = [], found = all.filter(({ whose }) => !whose);
  // Two steps that nobody does any more are two things to look after, however alike their days are.
  for (const { weight: _, among: __, ...item } of found) if (told.length < TOLD && !told.some((other) => item.still && other.still ? item.step === other.step : Math.min(other.next, item.next) - Math.max(other.last, item.last) >= SAME * Math.min(other.next - other.last, item.next - item.last))) told.push(item);
  return [...told, ...partsOf(all.filter(({ whose }) => whose), told)];
}

/** Two pauses on nearly the same days. */
const together = (a: Standstill, b: Standstill) => Math.min(a.next, b.next) - Math.max(a.last, b.last) >= SAME * Math.min(a.next - a.last, b.next - b.last);

/** Round SS: those of one person or machine: one line for all steps of the same days, without those whose cases are told of already. */
function partsOf(found: readonly Found[], told: readonly Standstill[]): Standstill[] {
  const groups: { items: Found[]; weight: number }[] = [], closed = found.filter(({ whose }) => whose?.left && whose.label !== undefined);
  for (const item of found) {
    const ids = new Set(item.ids);
    // Round TH: the team says it in a word, its people do not.
    if (item.whose!.left?.people && closed.some((other) => together(other, item) && 2 * other.ids.reduce((sum, index) => sum + Number(ids.has(index)), 0) >= ids.size)) continue;
    if (told.some((other) => together(other, item) && 2 * other.ids.reduce((sum, index) => sum + Number(ids.has(index)), 0) >= ids.size)) continue;
    const group = groups.find(({ items: [first] }) => first.whose!.label === item.whose!.label && first.whose!.value === item.whose!.value && together(first, item));
    if (group) { group.items.push(item); group.weight += item.weight; } else groups.push({ items: [item], weight: item.weight });
  }
  // A machine and the one person who works it are the same pause.
  const kept: typeof groups = [];
  for (const group of groups.sort((a, b) => b.weight - a.weight)) { const [first] = group.items, ids = new Set(first.ids); if (!kept.some(({ items: [other] }) => (other.step === first.step || other.whose!.left && first.whose!.left) && together(other, first) && 2 * other.ids.reduce((sum, index) => sum + Number(ids.has(index)), 0) >= ids.size)) kept.push(group); }
  return kept.slice(0, PARTS_TOLD).map(({ items: [{ weight: _, among: __, ...first }, ...others] }) => ({ ...first, ...(others.length ? { whose: { ...first.whose!, also: others.map(({ step, ids }) => ({ step, cases: ids.length })) } } : {}) }));
}

/**
 * Round LM-C251: of these cases, which waited longer than usual where they are when the log ends, those that wait for a step nobody has done since:
 * "344 cases stop early. Leave them out" was said of the very ones that somebody has to look after, and "4% end with “Repaired”".
 */
export function* stalledCaseSlices(table: LogCases["table"], stopped: readonly { index: number; step: number }[]): Slices<number[]> {
  if (stopped.length < WAITED) return [];
  const { names, offsets, steps } = table, width = names.length;
  if (width > MOST_STEPS) return [];
  const at = new Set(stopped.map(({ step }) => step)), next = new Map(Array.from(at, (step) => [step, new Float64Array(width)] as const)), lists = names.map((_, step) => next.get(step));
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event + 1 < offsets[index + 1]; event++) { const own = lists[steps[event]]; if (own) own[steps[event + 1]]++; } });
  // Round LM-C252: also where only the cases of one kind go.
  const asked = new Set(Array.from(next.values(), (counts) => { const all = counts.reduce((sum, count) => sum + count, 0); return Array.from(counts.keys()).filter((step) => counts[step] > 0 && counts[step] >= SOME_GO_THERE * all); }).flat());
  const waiting = new Set((yield* sinceOf(table, [[...asked].sort((a, b) => a - b).join()], () => foundSlices(table, UTC_CLOCK, calendarSeconds, asked))).flatMap(({ ids }) => [...ids]));
  return stopped.flatMap(({ index }) => waiting.has(index) ? [index] : []);
}

/** `among`: the cases with the value of `where`. */
type Found = Standstill & { weight: number; among?: (index: number) => boolean };

/** All there are, the weightiest first; `notSince`: of these steps only, and those not done again by the log's end. */
function* foundSlices(table: LogCases["table"], clock: LogClock, measure: SpanMeasure, notSince?: ReadonlySet<number>): Slices<Found[]> {
  const { names, ids, offsets, steps, ends, starts, people } = table, size = ids.length, width = names.length;
  if (size < FEWEST || width < 2 || width > MOST_STEPS) return [];
  // Times counted from each case's own start are no days.
  if (beginTogether(yield* caseSpanSlices(table, measure))) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // The events of each step in the order they were done, with the case of each; and how many of all fall on each day.
  const often = new Int32Array(width);
  let first = Infinity, final = -Infinity;
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) {
    const time = moment(at);
    if (Number.isNaN(time)) continue;
    often[steps[at]]++;
    if (time < first) first = time;
    if (time > final) final = time;
  } });
  const dayOf = (time: number) => Math.floor((time + clockOffset(clock, time) * 60_000) / DAY), begin = first < final ? dayOf(first) : 0, days = first < final ? dayOf(final) - begin + 1 : 0;
  if (days < 4 * 7 || days > 40_000) return [];
  const every = new Int32Array(days), ofStep = new Int32Array(days), columns = kindColumns(table.columns, people?.names ?? []).slice(0, MOST_COLUMNS), found: Found[] = [];
  // Round PJ: each event's case and day once, and the events of all steps in one go: the whole log was read again for every step, and the day of each worked out four times.
  const wanted = names.map((_, step) => often[step] >= FEWEST && !(notSince && !notSince.has(step))), eventsOf = wanted.map((own, step) => new Int32Array(own ? often[step] : 0)), filled = new Int32Array(width);
  const caseOf = new Int32Array(steps.length), dayAt = new Uint16Array(steps.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = moment(at), step = steps[at];
    caseOf[at] = index;
    if (Number.isNaN(time)) continue;
    every[dayAt[at] = dayOf(time) - begin]++;
    if (wanted[step]) eventsOf[step][filled[step]++] = at;
  } });
  // Round QB: how many values' pauses are looked at in all.
  const asked = wanted.filter(Boolean).length, askedOf = eventsOf.reduce((sum, { length }) => sum + columns.reduce((own, { values }) => own + Math.min(values.length, Math.floor(length / FEWEST)), 0), 0);
  for (let step = 0; step < width; step++) {
    if (!wanted[step]) continue;
    const events = eventsOf[step];
    const before = found.length;
    ofStep.fill(0);
    for (let place = 0; place < events.length; place++) ofStep[dayAt[events[place]]]++;
    found.push(...ofThese(step, events));
    yield;
    // Of one value only where all cases together went on.
    if (found.length > before) continue;
    for (const { label, values, of, changes } of columns) {
      const many = new Int32Array(values.length), latest = notSince ? new Float64Array(values.length).fill(-Infinity) : null;
      // Round LM-C251: asked of every log as it opens, only those are gathered that have not been done for some days.
      if (latest) for (const at of events) { const value = of[caseOf[at]]; if (value !== NO_VALUE && moment(at) > latest[value]) latest[value] = moment(at); }
      if (latest?.every((time) => final - time < DAYS * DAY)) continue;
      for (let place = 0; place < events.length; place++) { const value = of[caseOf[events[place]]]; if (value < many.length) many[value]++; }
      // Those of a value are gathered only where they are looked at.
      const own = Array.from(many, (count, value) => count >= FEWEST && count < 0.9 * events.length && !(latest && final - latest[value] < DAYS * DAY) ? new Int32Array(count) : null);
      if (own.every((list) => !list)) continue;
      many.fill(0);
      for (let place = 0; place < events.length; place++) { const at = events[place], value = of[caseOf[at]], list = value < own.length ? own[value] : null; if (list) list[many[value]++] = at; }
      for (const [value, list] of own.entries()) if (list) found.push(...ofThese(step, list, `${label} “${values[value]}”`, (index) => of[index] === value).filter(({ still, last }) => !still || !changes || begunSince(last + DAYS * DAY, of, value)));
      yield;
    }
  }
  if (!notSince) {
    const means = yield* ofEachOne();
    found.push(...yield* whoLeftSlices(table, clock, measure));
    // Round TG: and the team whose office is closed.
    const ended = yield* endedColumns();
    if (ended.size) means.push(...yield* stepMeansSlices(table, new Set(means.flatMap(({ label }) => label ?? [])), ended));
    for (const { label, values, of } of means) if (label !== undefined) { found.push(...yield* whoLeftSlices({ ...table, people: { names: values, of } }, clock, measure, label)); yield; }
  }
  found.sort((a, b) => b.weight - a.weight);
  return found;

  /** Round TG: a team sees nearly all of its cases through, so its column tells cases apart. Which of these have a value that no case begins with any more, while others do: what was done with it is asked step by step then. */
  function* endedColumns(): Slices<Set<string>> {
    const ended = new Set<string>();
    for (const { label, values, of } of columns) {
      const many = new Int32Array(values.length), latest = new Float64Array(values.length).fill(-Infinity);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const value = of[index], time = offsets[index] < offsets[index + 1] ? moment(offsets[index]) : NaN; if (value < many.length) { many[value]++; if (time > latest[value]) latest[value] = time; } } });
      const stopped = latest.filter((time, value) => many[value] >= FEWEST && final - time >= DAYS * DAY).length;
      if (stopped && many.some((count, value) => count >= FEWEST && final - latest[value] < DAYS * DAY)) ended.add(label);
    }
    return ended;
  }

  /** Round SS: the same of each person, and of each machine, room or team a step was done with, beside the others who do it. */
  function* ofEachOne(): Slices<StepMeans[]> {
    const means = yield* stepMeansSlices(table, new Set(columns.filter(({ changes }) => !changes).map((column) => column.label)));
    for (const { label, values, of } of means) {
      const many = new Int32Array(values.length * width), lists: { step: number; value: number; events: Int32Array }[] = [], list = new Int32Array(many.length).fill(-1);
      yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (of[at] >= 0) many[of[at] * width + steps[at]]++; });
      for (let step = 0; step < width; step++) if (wanted[step]) for (let value = 0; value < values.length; value++) {
        const count = many[value * width + step];
        if (count >= FEWEST && count < 0.9 * eventsOf[step].length) { list[value * width + step] = lists.length; lists.push({ step, value, events: new Int32Array(count) }); }
      }
      if (!lists.length) continue;
      const put = new Int32Array(lists.length), looked = lists.length;
      for (let step = 0; step < width; step++) { const events = eventsOf[step]; for (let place = 0; place < events.length; place++) { const at = events[place], own = of[at] < 0 ? -1 : list[of[at] * width + step]; if (own >= 0) lists[own].events[put[own]++] = at; } yield; }
      let day = -1;
      for (const { step, value, events } of lists) {
        if (step !== day) { day = step; ofStep.fill(0); for (const at of eventsOf[step]) ofStep[dayAt[at]]++; }
        // Events without a time are in no list.
        found.push(...ofThese(step, events.subarray(0, put[list[value * width + step]]), undefined, undefined, { label, value: values[value], looked, of: (at) => of[at] === value }));
        yield;
      }
    }
    return means;
  }

  function ofThese(step: number, events: Int32Array, where?: string, among?: (index: number) => boolean, whose?: { label?: string; value: string; looked: number; of: (at: number) => boolean }): Found[] {
    if (events.length < FEWEST) return [];
    // Only its days are read here: a log of millions is sorted for the few steps that did rest.
    const done = new Int32Array(days), week = new Float64Array(7);
    for (let place = 0; place < events.length; place++) done[dayAt[events[place]]]++;
    for (let day = 0; day < days; day++) week[weekday(day + begin)] += done[day];
    const busiest = Math.max(...week), usual = Array.from(week, (count) => count >= DONE_ON * busiest), own = (day: number) => usual[weekday(day + begin)] && every[day] > 0;
    let from = 0, to = days - 1;
    while (!done[from]) from++;
    while (!done[to]) to--;
    // The pauses between two days it was done on, in days it could have been: not those on which nobody did anything.
    const pauses: { after: number; until: number; rested: number }[] = [];
    let after = from, rested = 0, open = 0;
    for (let day = from + 1; day <= to; day++) if (done[day]) { pauses.push({ after, until: day, rested }); after = day; rested = 0; open++; } else if (own(day)) { rested++; open++; }
    // Whose the cases are that wait for one person when the log ends is not to be seen.
    const since = whose ? null : sinceThen();
    if (since || notSince) return since ? [since] : [];
    const [longest] = pauses.reduce<{ after: number; until: number; rested: number }[]>((most, pause) => !most.length || pause.rested > most[0].rested ? [pause] : most, []);
    if (!longest || longest.rested < SHORT_DAYS) return [];
    const pace = events.length / Math.max(1, open - longest.rested + 1), others = pauses.filter((pause) => pause !== longest).map((pause) => pause.rested).sort((a, b) => a - b), nearly = others[Math.min(others.length - 1, Math.floor(NEARLY * others.length))] ?? 0;
    if (!others.length || !(longest.rested >= DAYS && pace * longest.rested >= DUE && longest.rested >= LONGER * Math.max(1, nearly)) && !(pace * longest.rested >= SURELY_DUE && longest.rested >= 2 * others.at(-1)!)) return [];
    // The house was closed, or the log has nothing of these days: then the other steps rested as well.
    let meanwhile = 0, inside = 0, all = 0, outside = 0, forOthers = 0, usually = 0;
    for (let day = from; day <= to; day++) { if (!own(day)) continue; const rest = every[day] - done[day], beside = ofStep[day] - done[day]; if (day > longest.after && day < longest.until) { meanwhile += rest; forOthers += beside; inside++; } else { all += rest; usually += beside; outside++; } }
    if (meanwhile / inside < GOES_ON * all / Math.max(1, outside)) return [];
    // Nor is it one value's where the step rested for the others too, for some of these days or all of them.
    const dueThem = usually / Math.max(1, outside) * inside;
    if (where && dueThem >= DUE_FOR_OTHERS && forOthers < GOES_ON * dueThem) return [];
    if (whose && !(dueThem >= DUE_FOR_OTHERS && forOthers >= GOES_ON * dueThem)) return [];
    let last = -Infinity, next = Infinity;
    for (const at of events) { const time = moment(at), day = dayAt[at]; if (day === longest.after && time > last) last = time; if (day === longest.until && time < next) next = time; }
    // Who came to it while it stood still, and how long all others wait.
    const held: number[] = [], waits: number[] = [], came: number[] = [], otherwise: number[] = [], earlier: number[] = [], later: number[] = [], beside = BESIDE * (next - last);
    for (const at of events) {
      const index = caseOf[at], since = at > offsets[index] ? ends[at - 1] : NaN, until = moment(at);
      if (!(until >= since) || at > offsets[index] && steps[at - 1] === step) continue;
      if (since >= last && since < next && until >= next) { held.push(index); waits.push(measure(since, until)); came.push(since); }
      else {
        const wait = measure(since, until);
        otherwise.push(wait);
        if (since >= next && since < next + beside) later.push(wait);
        // Round SC: whoever came shortly before and waited through it would have been done sooner by as long as it rested. In a storm no visits were made for nine
        // days, and that 1,183 cases waited 17 days for theirs instead of 7 was not told, as those that had come before waited longer for it as well.
        if (since < last && since >= last - beside) earlier.push(until >= next ? Math.max(0, wait - measure(last, next)) : wait);
      }
    }
    const waited = middleOf(inOrder(Float64Array.from(waits))), sorted = inOrder(Float64Array.from(otherwise)), typical = middleOf(sorted);
    if (held.length < WAITED || otherwise.length < FEWEST / 2 || !(waited >= FAR * typical) || !(waited - typical >= measureOfDay())) return [];
    // Round LM-C251: where a step before it takes three weeks longer, nothing comes to this one for three weeks.
    if (!(waited >= THROUGH * measure(last, next))) return [];
    // Round QB: nor is it one where waits differ widely anyway. "With Machine “M10”, “Work started” was not done between 15 Jan and 22 Jan 2024: 10 cases waited
    // for it, typically 97 days instead of 14 days" was luck, one of thousands of such weeks: whoever still waits then waits long. Each case would have been
    // done by the end of the pause as often as the others are that wait so long; how unlikely it is that none was is what tells.
    if (due(came, sorted, last, next) < dueAmong((whose ? whose.looked : where ? askedOf : asked) * Math.max(1, open / longest.rested))) return [];
    // Nor can it be told from a wait that is longer for good while hardly any case has come and gone since.
    if (later.length < SEEN) return [];
    // An appointment is given three weeks ahead from September on, not one: for two weeks nobody comes, and nothing stood still.
    if ([earlier, later].some((own) => own.length >= SEEN && !(waited >= FAR * middleOf(inOrder(Float64Array.from(own)))))) return [];
    if (restedForMost()) return [];
    if (whose && !theirs(whose.of)) return [];
    const by = whose ? undefined : doer(events, last, next), each = new Map(held.map((index, place) => [index, waits[place]]));
    return [{ step, ...(where ? { where, among } : {}), last, next, ...(by ? { by } : {}), ...(whose ? { whose: { ...(whose.label === undefined ? {} : { label: whose.label }), value: whose.value, ...(whose.label === undefined && didNothing(whose.of, last, next) ? { away: true as const } : {}) } } : {}), waited, usual: typical, ids: Int32Array.from(each.keys()), waits: Float64Array.from(each.values()), weight: held.length * (waited - typical) }];

    /**
     * Round SS: hardly any of the others' cases that came in these days lay as long. Where theirs do as well, the step lags and not this one; that a second one is on holiday in
     * the same weeks, or another lathe is broken, makes no such lag.
     */
    function theirs(of: (at: number) => boolean): boolean {
      let long = 0, all = 0;
      for (const at of eventsOf[step]) {
        const index = caseOf[at], since = at > offsets[index] ? ends[at - 1] : NaN, until = moment(at);
        if (of(at) || !(since >= last && since < next && until >= since) || steps[at - 1] === step) continue;
        all++;
        // The others were at home on the last weekend too.
        if (measure(since, until) >= Math.max(FAR * typical, waited / 2)) long++;
      }
      return long <= OTHERS_LIE * all;
    }

    /**
     * Round SC: nobody waits for "No access". Where most that come as far go on to another step ("Installed"), and hardly any did in these days either, it
     * is that step that stood still, told by itself where enough waited for it.
     */
    function restedForMost(): boolean {
      const before = new Int32Array(width), after = new Int32Array(width), meanwhile = new Int32Array(width);
      for (const at of events) if (at > offsets[caseOf[at]]) before[steps[at - 1]]++;
      const from = before.indexOf(Math.max(...before));
      for (let at = 0; at + 1 < steps.length; at++) if (steps[at] === from && caseOf[at + 1] === caseOf[at] && (!among || among(caseOf[at]))) { const time = moment(at + 1); after[steps[at + 1]]++; if (time > last && time < next) meanwhile[steps[at + 1]]++; }
      const most = after.indexOf(Math.max(...after));
      return most !== step && meanwhile[most] < GOES_ON * after[most] * (next - last) / (days * DAY);
    }

    /** How long before the end of the log this step may have begun without being in it (ms): as long as nearly all of its times took, unless those not over are listed too. */
    function unseen(): number {
      if (!starts) return 0;
      const took: number[] = [];
      for (const at of events) {
        if (Number.isNaN(starts[at])) { if (at + 1 === offsets[caseOf[at] + 1]) return 0; } else if (ends[at] > starts[at]) took.push(ends[at] - starts[at]);
      }
      return took.length >= FEWEST / 2 ? inOrder(Float64Array.from(took))[Math.floor(NEARLY_ALWAYS * (took.length - 1))] : 0;
    }

    /** Round LM-C251: the same of the days from the last time it was done to the end of the log, and the cases that have come to it and still wait. */
    function sinceThen(): Found | null {
      let quiet = 0, meanwhile = 0, all = 0, outside = 0;
      // Round LM-C281: a tool sent away to be calibrated takes two weeks there and is in the log once that is over: "“Calibrated outside” has not been
      // done since 3 Dec: 13 cases wait" was told of 13 that were there. What began in the time it takes before the end is not to be seen yet.
      const seen = dayOf(final - unseen()) - begin;
      for (let day = from; day <= Math.min(seen, days - 1); day++) { if (!own(day)) continue; const rest = every[day] - done[day]; if (day > to) { meanwhile += rest; quiet++; } else { all += rest; outside++; } }
      const others = pauses.map((pause) => pause.rested).sort((a, b) => a - b), nearly = others[Math.min(others.length - 1, Math.floor(NEARLY * others.length))] ?? 0;
      if (quiet < DAYS || !others.length || events.length / (open + 1) * quiet < DUE || quiet < LONGER * Math.max(1, nearly) || quiet <= others.at(-1)! || quiet > LATELY * outside || meanwhile / quiet < GOES_ON * all / Math.max(1, outside)) return null;
      let last = -Infinity;
      const waits: number[] = [];
      for (const at of events) { const index = caseOf[at], until = moment(at); if (until > last) last = until; if (at > offsets[index] && steps[at - 1] !== step && until >= ends[at - 1]) waits.push(measure(ends[at - 1], until)); }
      if (waits.length < FEWEST / 2) return null;
      const usual = middleOf(inOrder(Float64Array.from(waits))), next = new Float64Array(width), came = new Float64Array(width), stopped: number[] = [], long = (at: number) => ends[at] < last && measure(ends[at], last) >= FAR * usual;
      for (let index = 0; index < size; index++) {
        if (among && !among(index)) continue;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) {
          if (at + 1 === offsets[index + 1] && ends[at] <= final) stopped.push(index);
          // What usually came of a step is asked of the time before.
          if (!long(at)) continue;
          came[steps[at]]++;
          if (at + 1 < offsets[index + 1] && steps[at + 1] === step) next[steps[at]]++;
        }
      }
      const ways = new Map<number, (index: number) => boolean>(), goesThere = (index: number, from: number) => { if (next[from] >= GO_THERE * came[from]) return true; let way = ways.get(from); if (!way) ways.set(from, way = next[from] >= SOME_GO_THERE * came[from] ? byKind(step, from, long, among) : () => false); return way(index); };
      const held = stopped.filter((index) => { const at = offsets[index + 1] - 1, from = steps[at]; return dayOf(ends[at]) - begin <= seen && from !== step && came[from] > 0 && (ends[at] >= last || measure(ends[at], last) <= usual) && goesThere(index, from); });
      const each = Float64Array.from(held, (index) => measure(ends[offsets[index + 1] - 1], final)), waited = middleOf(inOrder(Float64Array.from(each)));
      if (held.length < WAITED || !(waited >= FAR * usual) || !(waited - usual >= measureOfDay()) || !(waited >= THROUGH * measure(last, final))) return null;
      const by = doer(events, last, Infinity);
      return { step, ...(where ? { where, among } : {}), last, next: final, still: true, ...(by ? { by } : {}), waited, usual, ids: Int32Array.from(held), waits: each, weight: held.length * (waited - usual) };
    }
  }

  /**
   * Round LM-C303: an app's version 5.2.0 came on 1 November, and whoever did anything since has it: "With version “5.1.3”, “First Project Created”
   * has not been done since 31 Oct" said that those with the old one are the ones who never came back. Of a value that cases leave for another one,
   * it is asked whether any case has begun with it some days later.
   */
  function begunSince(last: number, of: Uint8Array, value: number): boolean {
    for (let index = 0; index < size; index++) if (of[index] === value && offsets[index] < offsets[index + 1] && moment(offsets[index]) > last) return true;
    return false;
  }

  /** Round QB: how many of the cases that came at these times should have gone on between `last` and `next`, by how long the others waited (`sorted`): the logarithm of the odds that none did. */
  function due(came: readonly number[], sorted: Float64Array, last: number, next: number): number {
    const still = (seconds: number) => { let low = 0, high = sorted.length; while (low < high) { const middle = (low + high) >> 1; if (sorted[middle] > seconds) high = middle; else low = middle + 1; } return (sorted.length - low + 0.5) / (sorted.length + 1); };
    return came.reduce((sum, since) => sum + Math.log((since < last ? still(measure(since, last)) : 1) / still(measure(since, next))), 0);
  }

  /** Round LM-C252: which cases go on from one step to another, by the column, or the amount from which on, that parts those that do from the others best. */
  function byKind(step: number, from: number, long: (at: number) => boolean, among?: (index: number) => boolean): (index: number) => boolean {
    const cases: number[] = [], goes: boolean[] = [];
    for (let index = 0; index < size; index++) if (!among || among(index)) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === from && long(at)) { cases.push(index); goes.push(at + 1 < offsets[index + 1] && steps[at + 1] === step); }
    let best = TOLD_BY * cases.length, way = (_: number) => false;
    for (const { values, of } of columns) {
      const there = new Float64Array(values.length), all = new Float64Array(values.length);
      cases.forEach((index, place) => { const value = of[index]; if (value < values.length) { all[value]++; if (goes[place]) there[value]++; } });
      const right = all.reduce((sum, count, value) => sum + Math.max(there[value], count - there[value]), 0);
      if (right > best) { best = right; way = (index) => of[index] < values.length && all[of[index]] >= OF_KIND && there[of[index]] >= GO_THERE * all[of[index]]; }
    }
    // Or an amount from which on they do: a "Second approval" is for the large ones.
    for (const { last, likely } of table.amounts?.columns ?? []) {
      if (likely === null) continue;
      const known = cases.flatMap((index, place) => Number.isNaN(last[index]) ? [] : [{ amount: last[index], goes: goes[place] }]).sort((a, b) => a.amount - b.amount), all = known.reduce((sum, item) => sum + Number(item.goes), 0);
      let below = 0;
      known.forEach((item, place) => {
        if (place && item.amount > known[place - 1].amount && known.length - place >= OF_KIND && all - below >= GO_THERE * (known.length - place) && place - below + all - below > best) { best = place - below + all - below; way = (index) => last[index] >= item.amount; }
        below += Number(item.goes);
      });
    }
    return way;
  }

  /** A day's length by the clock the waits are counted on: working hours have fewer. */
  function measureOfDay(): number { return measure(first, first + 7 * DAY) / 7; }

  /** Whoever `of` stands for did nothing in the log on the days between these two times. */
  function didNothing(of: (at: number) => boolean, last: number, next: number): boolean {
    const from = dayOf(last) - begin, until = dayOf(next) - begin;
    for (let at = 0; at < steps.length; at++) if (of(at) && dayAt[at] > from && dayAt[at] < until) return false;
    return true;
  }

  function doer(events: Int32Array, last: number, next: number): Standstill["by"] | undefined {
    if (!people) return undefined;
    const counts = new Map<number, number>();
    for (const at of events) counts.set(people.of[at], (counts.get(people.of[at]) ?? 0) + 1);
    const [[who, most]] = [...counts].sort(([, a], [, b]) => b - a);
    if (who < 0 || most < ALONE * events.length) return undefined;
    let away = true;
    for (let at = 0; at < steps.length && away; at++) if (people.of[at] === who && ends[at] > last && moment(at) < next) away = false;
    return { name: (people.spelled ?? people.names)[who], always: most === events.length, away };
  }
}

/** "1 Aug" of a day in the year of the other one, "1 Aug 2025" else. */
const daysBetween = (clock: LogClock, last: number, next: number): string => {
  const [from, to] = [last, next].map((time) => clockDay(clock, time));
  return `between ${from.slice(0, 4) === to.slice(0, 4) ? dayWords(from).replace(/ \d{4}$/, "") : dayWords(from)} and ${dayWords(to)}`;
};

/** "Ravi Nair", "Team “Lisbon”". */
const whoseWords = ({ label, value }: { label?: string; value: string }) => label === undefined ? value : `${label} “${value}”`;
const stepOf = ({ step, name }: Pick<Standstill, "step" | "name">, names: readonly string[]) => name ?? names[step];

/** What was not done, and when: "“Refund approved” was not done between 1 Aug and 25 Aug 2025", "“Inspected” has not been done since 31 Oct 2025". */
const restedWords = (step: string, { last, next, still }: Standstill, clock: LogClock) => still ? `“${step}” has not been done since ${dayWords(clockDay(clock, last))}` : `“${step}” was not done ${daysBetween(clock, last, next)}`;

/** "“Refund approved” was not done between 1 Aug and 25 Aug 2025: 47 cases waited for it, typically 11.3 days instead of 8 hours. Only m.keller does it, and did nothing else in the log then."
 * "“Citizen informed” has not been done since 14 Nov 2025: 214 cases wait where it usually comes next, typically for 9 days so far instead of 6 hours." */
export function standstillSentence(item: Standstill, names: readonly string[], clock: LogClock, duration: (seconds: number) => string): ComparisonText[] {
  const { where, still, by, whose, waited, usual, ids } = item, cases = `${ids.length.toLocaleString("en-US")} cases`;
  if (whose?.left) {
    const { by, and, others, waiting, begins, hardly, people } = whose.left, named = (value: string) => whose.label === undefined ? value : `“${value}”`, whoLeft = whoseWords(whose), little = hardly ? "hardly anything" : "nothing", but = begins === undefined ? "" : ` but “${names[begins]}”`, day = dayWords(clockDay(clock, item.last)), goOn = and !== undefined ? `${named(by!)} and ${named(and)} went on with them` : by ? `${named(by)} went on with them` : `${others > 1 ? `${others} others` : "others"} went on with them`;
    return still ? [{ b: `${whoLeft} ${people ? "have" : "has"} done ${little}${but} since ${day}` }, `: ${cases} that were ${people ? "theirs" : whose.label === undefined ? `${whose.value}’s` : `with ${whoLeft}`} still wait, typically for ${duration(waited)} so far instead of ${duration(usual)}.`]
      : [{ b: `${whoLeft} did ${little}${but} after ${day}` }, `: ${cases} waited until ${goOn}, most from ${dayWords(clockDay(clock, item.next)).replace(day.slice(-5), "")} on, typically ${duration(waited)} instead of ${duration(usual)}.${waiting ? ` ${waiting.toLocaleString("en-US")} more still ${waiting === 1 ? "waits" : "wait"}.` : ""}`];
  }
  if (whose) {
    const step = `“${stepOf(item, names)}”`, days = daysBetween(clock, item.last, item.next), { also = [] } = whose;
    return [
      { b: whose.label !== undefined ? `${step} was not done with ${whose.label} “${whose.value}” ${days}` : whose.away ? `${whose.value} did nothing ${days}` : `${whose.value} did no ${step} ${days}` },
      `, while ${whose.away ? `others went on with ${step}` : "others went on"}: ${cases} waited until then, typically ${duration(waited)} instead of ${duration(usual)}.${also.length ? ` So did ${also.slice(0, 2).map(({ step: other, cases }) => `${cases.toLocaleString("en-US")} for “${names[other]}”`).join(also.length > 2 ? ", " : " and ")}${also.length > 2 ? ` and more for ${also.length - 2} other ${also.length === 3 ? "step" : "steps"}` : ""}.` : ""}`,
    ];
  }
  return [...(where ? ["With ", { b: where }, ", "] : []), { b: restedWords(stepOf(item, names), item, clock) }, `: ${still ? `${cases} wait where it usually comes next, typically for ${duration(waited)} so far` : `${cases} waited for it, typically ${duration(waited)}`} instead of ${duration(usual)}.${by ? ` ${by.always ? `Only ${by.name} does it` : `It is nearly always ${by.name} who does it`}${by.away ? still ? ", and has done nothing else in the log since" : ", and did nothing else in the log then" : ""}.` : ""}`];
}

/** Whether months in which cases took longer than before and after are those of a standstill: by their wait for the step, and with most of the
 * cases that waited, or most of the time they took longer by. */
export function behindStandstill({ step, ids, waited, usual, whose }: Standstill, { reasons, behind, mean, cases }: { reasons: readonly { to: number }[]; behind: Int32Array; mean: readonly [number, number]; cases: readonly [number, number] }): boolean {
  if (reasons[0]?.to !== step) return false;
  const started = new Set(behind), both = ids.reduce((sum, index) => sum + Number(started.has(index)), 0);
  // That most of one person's cases are among them does not make it that person's: the others' took longer too.
  return !whose && 2 * both >= ids.length || 2 * both * (waited - usual) >= (mean[1] - mean[0]) * cases[1];
}

/**
 * Round RC: what changed, without the months that were such a pause. "In short" left them out already, and Timing and the report said on one page that
 * cases with Risk “Medium” started in August took 4.9 days longer by the wait for the review, and that the one who does the reviews was away then.
 */
export function withoutStandstillSpells<C extends { spells?: readonly Parameters<typeof behindStandstill>[1][]; parts?: readonly OfOnesCases[]; kinds?: readonly { group: unknown; held: readonly [number, number]; deed: { kind: string; group?: { name: { words: string } } } }[] } | null | undefined>(changes: C, standstills: readonly Standstill[] | undefined): C {
  const spells = changes?.spells?.filter((spell) => !standstills?.some((item) => behindStandstill(item, spell))), parts = changes?.parts?.filter((part) => !standstills?.some((item) => behindLeaving(item, part))), kinds = changes?.kinds?.filter((kind) => !standstills?.some((item) => saysLeaving(item, kind)));
  if ((!spells || spells.length === changes!.spells!.length) && (!parts || parts.length === changes!.parts!.length) && (!kinds || kinds.length === changes!.kinds!.length)) return changes;
  const { spells: _, ...rest } = changes!;
  return { ...rest, ...(spells?.length ? { spells } : {}), ...(parts ? { parts } : {}), ...(kinds ? { kinds } : {}) } as C;
}

/** A change of the cases of one person, or of any other part. */
interface OfOnesCases { group: { holds: (index: number) => boolean }; mean: readonly [number, number]; cases: readonly [number, number]; }
/** Round TF: that since August the cases of whoever took over from somebody who left take 6.6 days longer: most of it is what those cases had lain before. */
function behindLeaving({ whose, still, ids, waits, usual }: Standstill, { group, mean, cases }: OfOnesCases): boolean {
  if (!whose?.left || still || !(mean[1] > mean[0])) return false;
  return 2 * ids.reduce((sum, index, place) => sum + (group.holds(index) ? Math.max(0, waits[place] - usual) : 0), 0) >= (mean[1] - mean[0]) * cases[1];
}

/** Round TG: nor is it news beside it that since July none of the cases is the closed team's. */
const saysLeaving = ({ whose }: Standstill, { group, held, deed }: { group: unknown; held: readonly [number, number]; deed: { kind: string; group?: { name: { words: string } } } }): boolean =>
  Boolean(whose?.left && whose.label !== undefined) && group === null && deed.kind === "of" && held[1] <= STRAYS_LEFT * held[0] && deed.group?.name.words === `cases with ${whoseWords(whose!)}`;
const STRAYS_LEFT = 0.02;

/** The cases that waited, as a filter names them. */
export const standstillCases = ({ where, last, next, still, whose, ...item }: Standstill, names: readonly string[], clock: LogClock): string => whose?.left ? `cases that lay after ${whoseWords(whose)} did nothing any more` : whose ? `cases that waited for “${stepOf(item, names)}” ${whose.label !== undefined ? `with ${whose.label} “${whose.value}”` : `by ${whose.value}`} ${daysBetween(clock, last, next)}` : `cases ${where ? `with ${where} ` : ""}${still ? `that wait for “${stepOf(item, names)}”, not done since ${dayWords(clockDay(clock, last))}` : `that waited for “${stepOf(item, names)}” ${daysBetween(clock, last, next)}`}`;

export function standstillTable(items: readonly Standstill[], names: readonly string[], working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Steps that stood still",
    columns: [{ header: "Step" }, { header: "Cases" }, { header: "Last done before", kind: "date" }, { header: "First done after", kind: "date" }, { header: "Done by" }, { header: "Cases that waited", kind: "count" }, { header: `Typical wait then (${unit})`, kind: "hours" }, { header: `Typical wait otherwise (${unit})`, kind: "hours" }],
    rows: items.map(({ where, last, next, still, by, whose, ids, waited, usual, ...item }) => [stepOf(item, names), where ? `with ${where}` : whose ? whose.label !== undefined ? `with ${whose.label} “${whose.value}”` : `by ${whose.value}` : "all", { date: last }, still ? "not done again" : { date: next }, by?.name ?? (whose && whose.label === undefined ? whose.value : ""), ids.length, hours(waited), hours(usual)]),
  };
}
