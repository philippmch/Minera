/**
 * Round LM-C33: work over every case of a log done in slices, so the browser
 * paints and answers clicks between them. A big log's Cases by attribute
 * (its columns counted, the whole log's counts, the longer and shorter cases,
 * the waits) ran as tasks of 0.6-2.3 s each right after the Event log opened
 * (130,000 cases of 1.06 million events, 8 further columns): nothing on the
 * page could be clicked for about 5 s.
 *
 * A sliced function is a generator that yields now and then (every
 * `SLICE_CASES` cases, see `inChunks`): `wholly` runs it at once (the same
 * answer as before, for tests and for a Keep that needs it now), `inSlices`
 * runs it for a few milliseconds at a time.
 */
export type Slices<T> = Generator<void | Promise<unknown>, T, void>;

/** How many `wholly` are under way, one within another. */
let whole = 0;
/** Round NH: whether the answer is needed now: work done by a helper thread (finding-help.ts) is not waited for then. */
export const neededNow = (): boolean => whole > 0;

/** Runs sliced work to its end at once. */
export function wholly<T>(work: Slices<T>): T {
  whole++;
  try {
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  } finally { whole--; }
}

/**
 * A log of more events has its Event log figures (Cases by attribute, the
 * cases cut short) worked out in slices after the page shows, a "Counting…"
 * line meanwhile; a smaller one at once (a few tens of milliseconds).
 */
export const SLICED_EVENTS = 20_000;

/** Raised by `inSlices` when its signal is aborted (the log or the view changed). */
export class SlicesStopped extends Error {
  constructor() { super("Stopped: the cases changed."); this.name = "SlicesStopped"; }
}

/** Lets the browser paint and handle input before going on (a message, not a timer: no 4 ms clamp). */
export function nextTurn(): Promise<void> {
  if (typeof MessageChannel === "undefined") return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}

/** Sliced work under way now: what somebody waits for, and what comes after that. */
let first = 0, next = 0, waitedFor = 0, quiet = 0;
/** How often work nobody waits for looks whether it may go on (ms). */
const QUIET_PAUSE = 50;

/** Whether sliced work gives way to other work: to what somebody waits for, or ("last") to all else; or all else to it ("first", and after that "next"). */
export type Quietly = boolean | "last" | "first" | "next";

/**
 * Runs sliced work about `budget` milliseconds at a time, giving the browser a
 * turn in between; rejects with `SlicesStopped` once `signal` is aborted.
 * Round NG: `quietly` for what nobody waits for yet: it rests while other sliced work is under way.
 * Round NH: "last" for what may never be asked for: it rests while quiet work is under way too.
 * Round NI: "first" for the few tenths of a second that say the first thing of a big log: with ten views at work at once, each had to wait for nine others in every turn.
 * Round NP: "next" for what stands on the page still empty: on 3.1 million events the table of the columns, 8 s of work, took 28 beside twenty others whose answers are looked at later or not at all.
 * Work that offers a promise is waited for (a helper thread does it): the page is free, and quiet work goes on.
 */
export async function inSlices<T>(work: Slices<T>, signal?: AbortSignal, budget = 24, quietly: Quietly = false): Promise<T> {
  let started = startedTogether();
  const count = (by: number) => { if (quietly === "first") first += by; else if (quietly === "next") next += by; else if (!quietly) waitedFor += by; else if (quietly !== "last") quiet += by; };
  const begin = () => count(1), rest = () => count(-1);
  const mustRest = () => quietly !== "first" && (first > 0 || quietly !== "next" && (next > 0 || Boolean(quietly) && (waitedFor > 0 || quietly === "last" && quiet > 0)));
  begin();
  try {
    for (;;) {
      if (performance.now() - started >= budget || mustRest()) {
        await nextTurn();
        while (mustRest() && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, QUIET_PAUSE));
        started = performance.now();
      }
      if (signal?.aborted) throw new SlicesStopped();
      const step = work.next();
      if (step.done) return step.value;
      if (step.value) {
        rest();
        try { await untilStopped(step.value, signal); } finally { begin(); }
        started = performance.now();
      }
    }
  } finally { rest(); }
}

/** Waits for `work`, but no longer than until `signal` is aborted. */
function untilStopped(work: Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
  if (!signal) return work;
  let stop!: () => void;
  const stopped = new Promise<void>((resolve) => { stop = resolve; });
  signal.addEventListener("abort", stop, { once: true });
  return Promise.race([work, stopped]).finally(() => signal.removeEventListener("abort", stop));
}

let together: number | null = null;
/**
 * Round MV: when the sliced work begun in this task began: a view that starts a dozen of them as it appears shares one
 * budget among them. Each took its own there, one after another, and the page stood still for 0.4 s once a log opened.
 */
function startedTogether(): number {
  if (together === null) {
    together = performance.now();
    void nextTurn().then(() => { together = null; });
  }
  return together;
}

/**
 * Round MV: for work that waits for the browser anyway (a file read piece by
 * piece): call it often, it gives the page a turn once `budget` milliseconds of
 * work have gone by. Rejects with the signal's reason once that is aborted.
 */
export function turnTaker(signal?: AbortSignal, budget = 24): () => Promise<void> | undefined {
  let started = performance.now();
  const turn = async () => { await nextTurn(); signal?.throwIfAborted(); started = performance.now(); };
  return () => performance.now() - started >= budget ? turn() : undefined;
}

/** Pieces of text as a file's parts, made bytes one after another: a hundred megabytes at once hold the page. */
export async function textParts(pieces: readonly string[], signal?: AbortSignal): Promise<BlobPart[]> {
  if (pieces.length < 3) return [...pieces];
  const parts: Blob[] = [], turn = turnTaker(signal);
  for (const piece of pieces) { parts.push(new Blob([piece])); await turn(); }
  return parts;
}

/** Cases a slice of `inChunks` reads. */
export const SLICE_CASES = 128;

/**
 * Calls `visit` for `count` items, `SLICE_CASES` at a time, offering to pause
 * between them (the loop itself in a plain function, which runs as fast as
 * before: a loop body in a generator ran a quarter slower).
 */
export function* inChunks(count: number, visit: (from: number, to: number) => void): Slices<void> {
  for (let from = 0; from < count; from += SLICE_CASES) {
    visit(from, Math.min(count, from + SLICE_CASES));
    if (from + SLICE_CASES < count) yield;
  }
}

/**
 * Round OS: every so many of a log's cases, `visit`ed one by one, so that no more than about `events` of them are read: a
 * train's number comes back each day of the year, and 182 cases of 5,400 events held the page for seconds where a few hundred
 * short cases take none. `perCase`: how many events a case has on average.
 */
export function* spreadCases(count: number, perCase: number, { cases, events }: { cases: number; events: number }, visit: (index: number) => void): Slices<void> {
  const every = spreadBy(count, perCase, { cases, events }), together = Math.max(1, Math.min(SLICE_CASES, Math.floor(SLICE_EVENTS / Math.max(1, perCase))));
  let done = 0;
  for (let index = 0; index < count; index += every) {
    visit(index);
    if (++done % together === 0) yield;
  }
}
/** Which cases those are: every so many; twenty at least where there are as many, however long. */
export const spreadBy = (count: number, perCase: number, { cases, events }: { cases: number; events: number }) => Math.max(1, Math.ceil(count / cases), Math.min(Math.ceil(count * perCase / events), Math.floor(count / 20)));
const SLICE_EVENTS = 10_000;

/** Round PC: `tell`: an answer another thread worked out; one there is already stays. Round PD: whoever waits for one that is under way here gets it, too. */
export interface SharedSlices<T> { (log: object, by: readonly unknown[], make: () => Slices<T>): Slices<T>; tell(log: object, by: readonly unknown[], value: T): void; }

/** The answers `sharedSlices` keeps for one log, the latest first: calendar time and one schedule of working hours. */
const SHARED_ANSWERS = 2;

/**
 * Round MV: sliced work over a log's cases that several views ask for (the
 * Event log, Timing, Compare and the report each counted the log's columns
 * again, a second on 80,000 cases): done once for the same `log` and `by`, and
 * by two views asking at the same time together. The answer lives as long as
 * the log's cases; nobody may change it.
 */
export function sharedSlices<T>(): SharedSlices<T> {
  interface Shared { by: readonly unknown[]; /** Null once done: Round NT: a generator that has ended still holds all it worked with, 300 MB of a log of 3 million events. */ work: Slices<T> | null; answer: { value: T } | null; }
  const logs = new WeakMap<object, Shared[]>(), known = (log: object, by: readonly unknown[]) => logs.get(log)?.find((other) => other.by.length === by.length && other.by.every((item, index) => Object.is(item, by[index])));
  const answered = function* (log: object, by: readonly unknown[], make: () => Slices<T>): Slices<T> {
    const all = logs.get(log) ?? [];
    let shared = known(log, by);
    if (!shared) logs.set(log, [shared = { by, work: make(), answer: null }, ...all].slice(0, SHARED_ANSWERS));
    while (!shared.answer) {
      let step: IteratorResult<void | Promise<unknown>, T>;
      try { step = shared.work!.next(); } catch (error) { logs.set(log, logs.get(log)!.filter((other) => other !== shared)); throw error; }
      if (step.done) { shared.answer = { value: step.value }; shared.work = null; } else yield step.value;
    }
    return shared.answer.value;
  };
  return Object.assign(answered, { tell(log: object, by: readonly unknown[], value: T) { const own = known(log, by); if (own) { own.answer ??= { value }; own.work = null; } else logs.set(log, [{ by, work: null, answer: { value } }, ...logs.get(log) ?? []].slice(0, SHARED_ANSWERS)); } });
}

/** What another thread is at for a log, until it is there (`expected`). */
const coming = new WeakMap<object, Promise<void>>();
/**
 * Round PD: says that another thread works out what `onceThere` waits for with this log. The page began with it itself
 * as soon as a view asked, 2 to 3 s of its time on a million events, while a helper thread had nothing to do. Gives
 * what ends the waiting: whoever has no answer then works it out.
 */
export function expected(log: object): () => void {
  let over!: () => void;
  const own = new Promise<void>((resolve) => { over = resolve; });
  coming.set(log, own);
  return () => { if (coming.get(log) === own) coming.delete(log); over(); };
}
/** `make`, once what is expected of the log has come; at once where nothing is, or where the answer is needed now. */
export function* onceThere<T>(log: object, make: () => Slices<T>): Slices<T> {
  for (let own = coming.get(log); own && !neededNow(); own = coming.get(log)) yield own;
  return yield* make();
}

/**
 * Round NU: the same for what a view works out at once while it renders: an Undo shows cases that were on the screen a
 * moment ago, and going through 3 million events a dozen times kept them from it for a second.
 */
export function sharedOnce<K extends object, T>(): (of: K, by: readonly unknown[], make: () => T) => T {
  const known = new WeakMap<K, { by: readonly unknown[]; value: T }[]>();
  return (of, by, make) => {
    const all = known.get(of) ?? [], same = all.find((other) => other.by.length === by.length && other.by.every((item, index) => Object.is(item, by[index])));
    if (same) return same.value;
    const value = make();
    known.set(of, [{ by, value }, ...all].slice(0, SHARED_ANSWERS));
    return value;
  };
}

/** The activities a map leaves off, to tell one answer from another (`by`). */
export const hiddenKey = (hidden?: ReadonlySet<number>): string => [...hidden ?? []].sort((a, b) => a - b).join();

/** An answer known at once, as sliced work. */
// eslint-disable-next-line require-yield
export function* known<T>(value: T): Slices<T> { return value; }
