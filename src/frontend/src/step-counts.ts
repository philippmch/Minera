// Round NW: what is counted for each step after each other, for each person at each step, in tables.
//
// A finding about a log of 3.1 million events counts one of these for each event or more. In a Map that took most of its
// time; the numbers they go by are small ones (`step * steps + next`), so a list with a place for each does as well.

/** Tables have a place for each number below this (16 MB); above it a Map keeps those there are. */
const MOST = 2 ** 22;

/** How often each number below `limit` was met: for `Map<number, number>` with `map.set(key, (map.get(key) ?? 0) + 1)`. They are listed in the order they were met first, as a Map lists them. */
export class Counts implements Iterable<[number, number]> {
  private readonly table: Int32Array;
  private readonly places: Map<number, number> | null;
  private readonly met: number[] = [];

  constructor(limit: number) {
    this.places = limit > MOST ? new Map() : null;
    this.table = new Int32Array(this.places ? 0 : limit);
  }

  add(key: number): void {
    if (this.places) this.places.set(key, (this.places.get(key) ?? 0) + 1);
    else if (this.table[key]++ === 0) this.met.push(key);
  }
  /** 0 for one never met. */
  get(key: number): number { return (this.places ? this.places.get(key) : this.table[key]) ?? 0; }
  get size(): number { return this.places ? this.places.size : this.met.length; }
  keys(): Iterable<number> { return this.places ? this.places.keys() : this.met; }
  [Symbol.iterator](): IterableIterator<[number, number]> { return this.places ? this.places.entries() : this.met.map((key): [number, number] => [key, this.table[key]])[Symbol.iterator](); }
}

/**
 * The ways there are through a list of steps, each with a number of its own, from 0 on as they are met: `of(from, to)` is
 * the one of the steps from place `from` up to `to`. In a table by a number made of the steps, and looked up there step by
 * step: a text of each case's steps took longer than all else that is counted of it.
 */
export class Paths {
  /** Where each way was met first, and how many steps it has. */
  readonly first: number[] = [];
  readonly length: number[] = [];
  private table = new Int32Array(1 << 12);

  constructor(private readonly steps: Int32Array) {}

  get size(): number { return this.first.length; }

  of(from: number, to: number): number {
    const { steps } = this, length = to - from;
    let { table } = this;
    for (let slot = hashOf(steps, from, to) & table.length - 1; ; slot = slot + 1 & table.length - 1) {
      const known = table[slot] - 1;
      if (known < 0) {
        this.first.push(from);
        table[slot] = this.length.push(length);
        if (2 * this.size > table.length) this.grow();
        return this.size - 1;
      }
      if (this.length[known] !== length) continue;
      const other = this.first[known];
      let at = 0;
      while (at < length && steps[other + at] === steps[from + at]) at++;
      if (at === length) return known;
    }
  }
  /** The steps of one of them. */
  stepsOf(path: number): Int32Array { return this.steps.subarray(this.first[path], this.first[path] + this.length[path]); }

  private grow(): void {
    const table = new Int32Array(4 * this.table.length);
    for (let path = 0; path < this.size; path++) {
      let slot = hashOf(this.steps, this.first[path], this.first[path] + this.length[path]) & table.length - 1;
      while (table[slot]) slot = slot + 1 & table.length - 1;
      table[slot] = path + 1;
    }
    this.table = table;
  }
}

function hashOf(steps: Int32Array, from: number, to: number): number {
  let hash = to - from;
  for (let at = from; at < to; at++) hash = Math.imul(hash ^ steps[at], 0x9e3779b1) ^ hash >>> 15;
  return hash ^ hash >>> 16;
}
