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
export type Slices<T> = Generator<void, T, void>;


/** Runs sliced work to its end at once. */
export function wholly<T>(work: Slices<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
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

/**
 * Runs sliced work about `budget` milliseconds at a time, giving the browser a
 * turn in between; rejects with `SlicesStopped` once `signal` is aborted.
 */
export async function inSlices<T>(work: Slices<T>, signal?: AbortSignal, budget = 24): Promise<T> {
  let started = performance.now();
  for (;;) {
    if (signal?.aborted) throw new SlicesStopped();
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - started >= budget) {
      await nextTurn();
      started = performance.now();
    }
  }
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

/** An answer known at once, as sliced work. */
// eslint-disable-next-line require-yield
export function* known<T>(value: T): Slices<T> { return value; }
