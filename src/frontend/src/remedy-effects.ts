// Round LM-C376: how long the cases of a log would have taken had something about the process been different.
//
// Each step waits for what came before it: the latest step that is not merely going on beside it. With that the log is a
// chain of waits and of work, and a wait that is cut moves everything behind it up by as much; what goes on beside it is
// left where it is, so that two reviews at the same time are no faster for one of them being so. Nothing is simulated and
// nothing drawn by chance: with no change the cases are those of the log, to the second.

import { askedAfterOf } from "./asked-after";
import type { SpanMeasure } from "./attribute-breakdown";
import { MET, MISSED, RUNNING, type CaseTarget, type TargetResult, type TargetUnit } from "./case-target";
import type { FlatCases } from "./flat-cases";
import { numberList, type Numbers } from "./number-list";
import { type Remedy } from "./remedies";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";

/** Of the cases with two steps the share that have them the other way round, and how many at least, from which on the two go on beside each other (as in step-spans.ts). */
const EITHER_WAY = 0.1, TURNED = 3;
/** Steps looked back for the one waited for. */
const LOOK_BACK = 64;
/** Of the cases that do a step once, the share with another one from which on that one is needed whether the first is repeated or not. */
const NEEDED = 0.5;

export interface Chains {
  table: FlatCases;
  measure: SpanMeasure;
  /** For each step done (by its place in the table): the one it waited for, -1 at the beginning of a case; and how long (seconds; less than 0 where it began before that one was over). */
  before: Int32Array;
  wait: Float64Array;
  /** How long it took itself, where the log says when steps began. */
  work: Float64Array | null;
  /** 1 for two steps (`a * steps + b`) that go on beside each other; null where none do. */
  beside: Uint8Array | null;
  /** The step a case is over with, where its customer is only asked after it (asked-after.ts). */
  after: Uint8Array | null;
  endsAt: Int32Array | null;
  /** How long each case took (seconds), NaN without a time. */
  seconds: Float64Array;
}

const begins = ({ starts, ends }: FlatCases, at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];

function* besideSlices({ names, ids, offsets, steps, ends }: FlatCases): Slices<Uint8Array | null> {
  const count = names.length, before = new Int32Array(count * count), seen = new Int32Array(count).fill(-1), own: number[] = [];
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    own.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (Number.isNaN(ends[at]) || seen[step] === index) continue; seen[step] = index; for (const other of own) before[other * count + step]++; own.push(step); }
  } });
  let any = false;
  const beside = new Uint8Array(count * count);
  for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
    const one = before[a * count + b], other = before[b * count + a], turned = Math.min(one, other);
    if (turned >= TURNED && turned >= EITHER_WAY * (one + other)) { beside[a * count + b] = beside[b * count + a] = 1; any = true; }
  }
  return any ? beside : null;
}

const chainsOf = sharedSlices<Chains>();
/** The waits the cases are made of, worked out once for a log. */
export const chainSlices = (table: FlatCases, measure: SpanMeasure): Slices<Chains> => chainsOf(table, [measure], () => findChains(table, measure));
function* findChains(table: FlatCases, measure: SpanMeasure): Slices<Chains> {
  const { names, ids, offsets, steps, ends, starts } = table, count = names.length, events = ends.length, beside = yield* besideSlices(table), asked = yield* askedAfterOf(table);
  const before = new Int32Array(events).fill(-1), wait = new Float64Array(events), work = starts ? new Float64Array(events) : null, seconds = new Float64Array(ids.length).fill(NaN);
  const after = asked ? Uint8Array.from(names, (_, step) => Number(asked.asked.includes(step))) : null, endsAt = asked?.endsAt ?? null;
  const signed = (from: number, to: number) => to >= from ? measure(from, to) : -measure(to, from);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    let first = Infinity, last = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (Number.isNaN(ends[at])) continue;
      const begun = begins(table, at), row = steps[at] * count;
      if (begun < first) first = begun;
      if (ends[at] > last && !(after?.[steps[at]] && endsAt![index] >= 0)) last = ends[at];
      let waited = -1, until = -Infinity;
      for (let other = at - 1, least = Math.max(offsets[index], at - LOOK_BACK); other >= least; other--) if (ends[other] <= begun && ends[other] > until && !beside?.[row + steps[other]]) { waited = other; until = ends[other]; if (!starts) break; }
      before[at] = waited;
      if (waited >= 0) wait[at] = measure(until, begun);
      if (work) work[at] = signed(begun, ends[at]);
    }
    // What nothing came before begins when it did.
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (before[at] < 0 && !Number.isNaN(ends[at])) wait[at] = measure(first, begins(table, at));
    if (first <= last) seconds[index] = last > first ? measure(first, last) : 0;
  } });
  return { table, measure, before, wait, work, beside, after, endsAt, seconds };
}

/** A change as it is worked out: steps by their places among the names, the limit in seconds. */
interface Cut { kind: Remedy["kind"]; step: number; to: number; limit: number; /** Of "once": the steps needed all the same. */ needed: Uint8Array | null; }

const neededOf = sharedSlices<Uint8Array>();
/** The steps that at least half of the cases have that do `step` once. */
const neededSlices = (table: FlatCases, step: number): Slices<Uint8Array> => neededOf(table.names, [table, step], function* () {
  const { names, ids, offsets, steps } = table, holds = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  let cases = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) times++;
    if (times !== 1) continue;
    cases++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; holds[steps[at]]++; }
  } });
  return Uint8Array.from(holds, (held) => Number(held > 0 && held >= NEEDED * cases));
});

/** What a change does to the cases it is worked out for (the same places as in the table). */
export interface Effect {
  /** How long each case would have taken. */
  seconds: Float64Array;
  /** The cases in which something is cut, in the order of the table. */
  places: Int32Array;
  /** What would have become of each target (MET, MISSED and so on, as TargetResult.met). */
  met: Int8Array[];
}

/** `limits`: seconds of each change, in the order of `remedies`. Null where one names a step the log does not have. */
export function* effectSlices(chains: Chains, remedies: readonly Remedy[], limits: readonly number[], results: readonly TargetResult[] = []): Slices<Effect | null> {
  const { table, before, wait, work, beside, after, endsAt, seconds } = chains, { names, ids, offsets, steps, ends } = table, count = names.length, cuts: Cut[] = [];
  for (const [at, { kind, step, to }] of remedies.entries()) {
    const own = names.indexOf(step), next = kind === "wait" ? names.indexOf(to ?? "") : -1;
    if (own < 0 || kind === "wait" && next < 0) return null;
    cuts.push({ kind, step: own, to: next, limit: limits[at], needed: kind === "once" ? yield* neededSlices(table, own) : null });
  }
  const waits = new Map<number, number>(), none = new Uint8Array(count), most = new Float64Array(count).fill(Infinity), again = cuts.filter(({ kind }) => kind === "once");
  for (const { kind, step, to, limit } of cuts) {
    if (kind === "wait") waits.set(step * count + to, Math.min(limit, waits.get(step * count + to) ?? Infinity));
    else if (kind === "without") none[step] = 1;
    else if (kind === "work") most[step] = Math.min(limit, most[step]);
  }
  const into = Uint8Array.from(names, (_, step) => Number([...waits.keys()].some((pair) => pair % count === step)));
  const then = Float64Array.from(seconds), places: number[] = [], met = results.map(({ met: now }) => Int8Array.from(now)), turns = results.map(({ target }) => turnOf(target, table));
  const dated = results.some(({ target }) => target.due);
  let size = 0;
  for (let index = 0; index < ids.length; index++) size = Math.max(size, offsets[index + 1] - offsets[index]);
  // When each step of a case would have been over, in seconds since it began: as durations are counted, and by the calendar.
  const at = new Float64Array(size), day = dated ? new Float64Array(size) : null, zero = new Uint8Array(size);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    const low = offsets[index], high = offsets[index + 1];
    if (Number.isNaN(seconds[index])) continue;
    let cut = false;
    zero.fill(0, 0, high - low);
    for (const { step, needed } of again) {
      let first = -1, last = -1;
      for (let place = low; place < high; place++) if (steps[place] === step && !Number.isNaN(ends[place])) { if (first < 0) first = place; last = place; }
      if (last > first) { cut = true; for (let place = first + 1; place <= last; place++) if (!needed![steps[place]] || steps[place] === step || happened(place, low)) zero[place - low] = 1; }
    }
    if (!cut) for (let place = low; place < high && !cut; place++) cut = !Number.isNaN(ends[place]) && (none[steps[place]] === 1 || (work !== null && work[place] > most[steps[place]]) || (into[steps[place]] === 1 && before[place] >= 0 && wait[place] > (waits.get(steps[before[place]] * count + steps[place]) ?? Infinity)));
    if (!cut) continue;
    let least = Infinity;
    for (let place = low; place < high; place++) { const begun = begins(table, place); if (begun < least) least = begun; }
    let over = 0;
    for (let place = low; place < high; place++) {
      if (Number.isNaN(ends[place])) continue;
      const step = steps[place], off = zero[place - low] === 1 || none[step] === 1, waited = before[place];
      // The latest of all it has to wait for: with one of them done sooner it may be another.
      let ready = 0, dayReady = 0;
      if (waited >= 0) {
        ready = at[waited - low]; dayReady = day ? day[waited - low] : 0;
        if (beside || table.starts) for (let other = place - 1, lowest = Math.max(low, place - LOOK_BACK); other >= lowest; other--) {
          if (other === waited || ends[other] > begins(table, place) || beside?.[step * count + steps[other]] || at[other - low] <= ready) continue;
          ready = at[other - low]; if (day) dayReady = day[other - low];
        }
      }
      const whole = wait[place], limit = waited >= 0 && into[step] ? waits.get(steps[waited] * count + step) ?? Infinity : Infinity, left = off ? 0 : Math.min(whole, limit);
      const doing = work ? work[place] : 0, done = off ? 0 : Math.min(doing, most[step]);
      at[place - low] = ready + left + done;
      if (day) {
        const begun = begins(table, place), gap = (begun - (waited >= 0 ? ends[waited] : least)) / 1000, own = (ends[place] - begun) / 1000;
        day[place - low] = dayReady + (whole > 0 ? gap * left / whole : off ? 0 : gap) + (doing > 0 ? own * done / doing : off ? 0 : own);
      }
      if (at[place - low] > over && !(after?.[step] && endsAt![index] >= 0)) over = at[place - low];
    }
    if (over < seconds[index] - 0.001) { then[index] = over; places.push(index); }
    for (let result = 0; result < results.length; result++) if (!results[result].waits[index]) turns[result](index, over, at, day, least, met[result], results[result].met[index]);
  } });
  return { seconds: then, places: Int32Array.from(places), met };

  /** Whether the case did a step before: done again, it belongs to the repetition. */
  function happened(place: number, low: number): boolean {
    for (let other = low; other < place; other++) if (steps[other] === steps[place]) return true;
    return false;
  }
}

type Turn = (index: number, over: number, at: Float64Array, day: Float64Array | null, least: number, met: Int8Array, now: number) => void;
/** How a case that missed a target does against it with the new times. One late and still on its way (`waits`) stays as it is: nobody knows when it would have ended. */
function turnOf(target: CaseTarget, table: FlatCases): Turn {
  const { names, offsets, steps, ends, columns, dates } = table, column = target.by ? columns?.get(target.by.id) : undefined, own = column?.values.map((value) => target.by!.own.get(value) ?? target.seconds);
  const [from, to] = target.span ? target.span.map((name) => names.indexOf(name)) : [-1, -1], due = target.due ? dates?.get(target.due.id)?.at : undefined, wanted = target.due?.step ? names.indexOf(target.due.step) : -1;
  return (index, over, at, day, least, met, now) => {
    if (now !== MISSED) return;
    const low = offsets[index], high = offsets[index + 1];
    if (target.due) {
      if (!due || !day) return;
      let reached = -Infinity;
      for (let place = low; place < high; place++) if (!Number.isNaN(ends[place]) && (wanted < 0 || steps[place] === wanted)) reached = Math.max(reached, day[place - low]);
      if (reached > -Infinity && least + reached * 1000 <= due[index]) met[index] = MET;
      return;
    }
    const place = column ? column.of[index] : -1, limit = place < 0 || place >= (own?.length ?? 0) ? target.seconds : own![place];
    if (limit === null) return;
    if (!target.span) { if (over <= limit + 0.001) met[index] = MET; return; }
    let first = Infinity, begun = Infinity, reached = Infinity;
    for (let step = low; step < high; step++) if (steps[step] === from && ends[step] < begun) { begun = ends[step]; first = at[step - low]; }
    for (let step = low; step < high; step++) if (steps[step] === to && ends[step] >= begun && at[step - low] < reached) reached = at[step - low];
    if (reached < Infinity && reached - first <= limit + 0.001) met[index] = MET;
  };
}

/** How many of the cases a target is for keep it. */
export interface Kept { met: number; of: number; }
export interface Outcome {
  /** Finished cases, and those of them it changes; the seconds it takes off all of them together. */
  cases: number; changed: number; saved: number;
  median: readonly [now: number, then: number];
  mean: readonly [now: number, then: number];
  targets: { target: CaseTarget; now: Kept; then: Kept }[];
}

const keptOf = (met: Int8Array): Kept => { let held = 0, of = 0; for (const state of met) if (state === MET || state === MISSED) { of++; held += state; } return { met: held, of }; };
/** What an effect comes to for the finished cases, those that leave off on the way not counted where `out` says so. */
export function outcomeOf({ seconds }: Chains, effect: Effect, counts: (index: number) => boolean, results: readonly TargetResult[] = []): Outcome {
  const now: number[] = [], then: number[] = [];
  let changed = 0, saved = 0;
  for (let index = 0; index < seconds.length; index++) if (!Number.isNaN(seconds[index]) && counts(index)) { now.push(seconds[index]); then.push(effect.seconds[index]); const less = seconds[index] - effect.seconds[index]; if (less > 0) { changed++; saved += less; } }
  const typical = (values: number[]) => middleOf(inOrder(Float64Array.from(values))), mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return { cases: now.length, changed, saved, median: [typical(now), typical(then)], mean: [mean(now), mean(then)], targets: results.map(({ target, met }, at) => ({ target, now: keptOf(met), then: keptOf(effect.met[at]) })).filter(({ now: { of } }) => of > 0) };
}
/** The cases the times are told of: those that are over. */
export const finishedOnly = (running: Uint8Array) => (index: number): boolean => running[index] !== RUNNING;

/** Limits that read as one would set them, by unit. */
const ROUND = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 14, 15, 20, 25, 30, 40, 45, 50, 60, 70, 75, 80, 90, 100, 120, 150, 180, 200, 250, 300, 365, 400, 500, 600, 800, 1000], HOURS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36, 48];
/** The round limit next above `seconds`; whole days where the log knows only those. */
export function roundLimit(seconds: number, dayHours: number, days = false): { amount: string; unit: TargetUnit } {
  const day = dayHours * 3600, [unit, size]: [TargetUnit, number] = days || seconds > 2 * day ? ["days", day] : seconds > 2 * 3600 ? ["hours", 3600] : seconds > 120 ? ["minutes", 60] : ["seconds", 1];
  const amount = (unit === "hours" ? HOURS : ROUND).find((value) => (!days || Number.isInteger(value)) && value * size >= seconds - 1e-6) ?? Math.ceil(seconds / size);
  return { amount: String(amount), unit };
}

/** A wait or a step as the log has it. */
export interface WaitFound { from: number; to: number; times: number; median: number; }
const waitsOf = sharedSlices<{ waits: (WaitFound & { all: Float64Array })[]; works: { step: number; times: number; median: number; all: Float64Array }[] }>();
/** Every wait for the step before, and the work of each step, those with the most time first. */
export const waitsFoundSlices = (chains: Chains) => waitsOf(chains, [], function* () {
  const { table, before, wait, work } = chains, { names, steps, ends } = table, count = names.length, lists = new Map<number, Numbers>(), worked = work ? names.map(() => numberList()) : [];
  yield* inChunks(ends.length, (from, to) => { for (let at = from; at < to; at++) {
    if (Number.isNaN(ends[at])) continue;
    if (work) worked[steps[at]].push(work[at]);
    if (before[at] < 0) continue;
    const pair = steps[before[at]] * count + steps[at];
    let list = lists.get(pair);
    if (!list) lists.set(pair, list = numberList());
    list.push(wait[at]);
  } });
  const sum = (values: Float64Array) => values.reduce((all, value) => all + value, 0), waits: (WaitFound & { all: Float64Array })[] = [];
  for (const [pair, list] of lists) { const all = inOrder(list.all()); waits.push({ from: Math.floor(pair / count), to: pair % count, times: all.length, median: middleOf(all), all }); if (all.length > 10_000) yield; }
  const works = worked.flatMap((list, step) => { const all = inOrder(list.all()); return all.length ? [{ step, times: all.length, median: middleOf(all), all }] : []; });
  return { waits: waits.sort((a, b) => sum(b.all) - sum(a.all)), works: works.sort((a, b) => sum(b.all) - sum(a.all)) };
});

/** Times a wait must have been there, and cases a step must be repeated in; the least part of all the time it must take off; how many are proposed, and looked at. */
const FEWEST = 10, LEAST = 0.02, MOST = 6, TRIED = 12;
/** Of what a repetition takes, the part that must not be another's already told. */
const OF_ITS_OWN = 0.5;
const MOST_STEPS = 300;

/** What is worth a thought, by how much time it takes off: a wait held to what half of them keep to already, and steps done again and again. */
export function* suggestedSlices(chains: Chains, counts: (index: number) => boolean, { dayHours, days }: { dayHours: number; days: boolean }): Slices<Remedy[]> {
  const { table, seconds } = chains, { names, ids, offsets, steps } = table;
  if (names.length > MOST_STEPS) return [];
  const { waits, works } = yield* waitsFoundSlices(chains), size = { seconds: 1, minutes: 60, hours: 3600, days: dayHours * 3600 };
  const all = seconds.reduce((sum, value, index) => sum + (!Number.isNaN(value) && counts(index) ? value : 0), 0);
  if (!(all > 0)) return [];
  const tried: { remedy: Remedy; limit: number; likely: number }[] = [];
  const limited = (remedy: Pick<Remedy, "kind" | "step" | "to">, times: Float64Array, median: number) => {
    if (times.length < FEWEST) return;
    const round = roundLimit(Math.max(median, days ? dayHours * 3600 : 0), dayHours, days), limit = Number(round.amount) * size[round.unit], likely = times.reduce((sum, value) => sum + Math.max(0, value - limit), 0);
    if (likely > LEAST * all) tried.push({ remedy: { ...remedy, ...round }, limit, likely });
  };
  for (const { from, to, median, all: times } of waits) if (from !== to) limited({ kind: "wait", step: names[from], to: names[to] }, times, median);
  for (const { step, median, all: times } of works) limited({ kind: "work", step: names[step] }, times, median);
  const repeats = new Int32Array(names.length), again = new Float64Array(names.length), firsts = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1), told = new Int32Array(names.length).fill(-1);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const step = steps[at];
    if (seen[step] !== index) { seen[step] = index; firsts[step] = at; continue; }
    if (told[step] !== index) { told[step] = index; repeats[step]++; }
    again[step] += Math.max(0, chains.wait[at]);
  } });
  for (const step of [...names.keys()].filter((own) => repeats[own] >= FEWEST && !chains.after?.[own])) tried.push({ remedy: { kind: "once", step: names[step] }, limit: 0, likely: again[step] });
  const byKind = (kind: boolean) => tried.filter(({ remedy }) => (remedy.kind === "once") === kind).sort((a, b) => b.likely - a.likely).slice(0, TRIED);
  const found: { remedy: Remedy; limit: number; saved: number }[] = [], savedBy = function* (own: readonly { remedy: Remedy; limit: number }[]): Slices<number> { const effect = yield* effectSlices(chains, own.map(({ remedy }) => remedy), own.map(({ limit }) => limit)); return effect ? outcomeOf(chains, effect, counts).saved : 0; };
  for (const item of byKind(false)) { const saved = yield* savedBy([item]); if (saved > LEAST * all) found.push({ ...item, saved }); }
  const loops: typeof found = [], kept: typeof found = [];
  for (const item of byKind(true)) { const saved = yield* savedBy([item]); if (saved > LEAST * all) loops.push({ ...item, saved }); }
  // A check repeated once papers came in takes the request and the papers with it: one line, not three.
  for (const item of loops.sort((a, b) => b.saved - a.saved)) if (!kept.length || (yield* savedBy([...kept, item])) - (yield* savedBy(kept)) > OF_ITS_OWN * item.saved) kept.push(item);
  return [...found, ...kept].sort((a, b) => b.saved - a.saved).slice(0, MOST).map(({ remedy }) => remedy);
}
