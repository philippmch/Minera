/** Numbers in the first piece, and the most a later one holds. */
const FIRST = 32, MOST = 16_384;

/**
 * Round NJ: numbers gathered one at a time, in pieces that are never copied. An array that grows by one is copied into a
 * larger one again and again: what the findings of 940,000 events left behind that way was several hundred megabytes in
 * each of three threads.
 */
class NumberList<Piece extends Float64Array | Int32Array> {
  length = 0;
  private full: ArrayLike<number>[] = [];
  /** The piece being filled: a plain list at first, as most are short. */
  private piece: number[] | Piece = [];
  private filled = 0;
  private room = FIRST;

  constructor(private readonly make: (length: number) => Piece) {}

  push(value: number): void {
    if (this.filled === this.room) {
      this.full.push(this.piece);
      this.room = Math.min(MOST, this.room * 4);
      this.piece = this.make(this.room);
      this.filled = 0;
    }
    this.piece[this.filled++] = value;
    this.length++;
  }

  /** All of them, in the order they came; the caller's to change. */
  all(): Piece {
    const all = this.make(this.length);
    let at = 0;
    for (const piece of this.full) { all.set(piece, at); at += piece.length; }
    for (let index = 0; index < this.filled; index++) all[at++] = this.piece[index];
    return all;
  }
}

/** A list of any numbers. */
export type Numbers = NumberList<Float64Array>;
export const numberList = (): Numbers => new NumberList((length) => new Float64Array(length));
/** A list of places: whole numbers up to two billion. */
export type Places = NumberList<Int32Array>;
export const placeList = (): Places => new NumberList((length) => new Int32Array(length));
