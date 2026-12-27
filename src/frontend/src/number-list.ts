/** Numbers in the first piece of a list, and the most a later one holds; numbers in the blocks the pieces are parts of. */
const FIRST = 8, MOST = 16_384, BLOCK = 65_536;

/**
 * Round NK: where the lists of one kind take their pieces from, one after the other: a findings pass has a list for each
 * value at each step, tens of thousands of them, and an array of its own for every piece took longer than the numbers.
 */
class Shelf<Block extends Float64Array | Int32Array> {
  block: Block;
  /** Where the piece taken last begins. */
  from = 0;
  private free = 0;

  constructor(readonly make: (length: number) => Block) { this.block = make(0); }

  take(room: number): void {
    if (this.free + room > this.block.length) { this.block = this.make(BLOCK); this.free = 0; }
    this.from = this.free;
    this.free += room;
  }
}

/**
 * Round NJ: numbers gathered one at a time, in pieces that are never copied. An array that grows by one is copied into a
 * larger one again and again: what the findings of 940,000 events left behind that way was several hundred megabytes in
 * each of three threads.
 */
class NumberList<Block extends Float64Array | Int32Array> {
  /** The full pieces, and how many numbers they hold. */
  private full: Block[] | null = null;
  private before = 0;
  /** The piece being filled: from `from` up to `end` of `block`, its next number at `at`. */
  private block: Block;
  private from = 0;
  private at = 0;
  private end = 0;

  constructor(private readonly shelf: Shelf<Block>) { this.block = shelf.block; }

  get length(): number { return this.before + this.at - this.from; }

  push(value: number): void {
    if (this.at === this.end) this.more();
    this.block[this.at++] = value;
  }

  private more(): void {
    const { shelf } = this, held = this.end - this.from, room = held ? Math.min(MOST, held * 2) : FIRST;
    if (held) { (this.full ??= []).push(this.block.subarray(this.from, this.end) as Block); this.before += held; }
    shelf.take(room);
    this.block = shelf.block;
    this.from = this.at = shelf.from;
    this.end = this.from + room;
  }

  /** All of them, in the order they came; the caller's to change. */
  all(): Block {
    const all = this.shelf.make(this.length);
    let at = 0;
    if (this.full) for (const piece of this.full) { all.set(piece, at); at += piece.length; }
    all.set(this.block.subarray(this.from, this.at), at);
    return all;
  }
}

const numbers = new Shelf((length) => new Float64Array(length)), places = new Shelf((length) => new Int32Array(length));

/** A list of any numbers. */
export type Numbers = NumberList<Float64Array>;
export const numberList = (): Numbers => new NumberList(numbers);
/** A list of places: whole numbers up to two billion. */
export type Places = NumberList<Int32Array>;
export const placeList = (): Places => new NumberList(places);

/**
 * Round OR: rising places, kept as where each run of them begins and ends. Which of a million times came after a step are
 * nearly all of them, or one stretch after another, and 20 million places in 1,500 lists took longer than all else about them.
 */
export class Runs {
  length = 0;
  private readonly ends = new NumberList(places);
  private from = 0;
  private to = 0;
  push(place: number): void {
    if (place !== this.to) { if (this.to > this.from) { this.ends.push(this.from); this.ends.push(this.to); } this.from = place; }
    this.to = place + 1;
    this.length++;
  }
  all(): Int32Array {
    const all = new Int32Array(this.length), ends = this.ends.all();
    let at = 0;
    for (let run = 0; run < ends.length; run += 2) for (let place = ends[run]; place < ends[run + 1]; place++) all[at++] = place;
    for (let place = this.from; place < this.to; place++) all[at++] = place;
    return all;
  }
}

/** The kinds of lists `numbersOf` makes. */
type ListOf<List> = new (length: number) => List;
type AnyNumbers = Uint8Array | Int8Array | Uint16Array | Int16Array | Int32Array | Float64Array;
/**
 * Round NK: `Kind.from(source, value)`, which a browser takes ten times as long for: it goes through the source by its
 * iterator. A finding asks something of all 120,000 cases of a log that way a few hundred times. `source` may be how many
 * there are, and `value` then goes by the place alone.
 */
export function numbersOf<List extends AnyNumbers>(kind: ListOf<List>, source: number, value: (nothing: undefined, place: number) => number): List;
export function numbersOf<List extends AnyNumbers, Item>(kind: ListOf<List>, source: ArrayLike<Item>, value: (item: Item, place: number) => number): List;
export function numbersOf<List extends AnyNumbers, Item>(kind: ListOf<List>, source: ArrayLike<Item> | number, value: (item: Item, place: number) => number): List {
  const list = new kind(typeof source === "number" ? source : source.length);
  if (typeof source === "number") for (let place = 0; place < source; place++) list[place] = value(undefined as Item, place);
  else for (let place = 0; place < source.length; place++) list[place] = value(source[place], place);
  return list;
}
