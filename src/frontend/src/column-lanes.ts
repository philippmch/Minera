// Where the boxes of a graph drawn from left to right stand in their columns, and the lanes that keep its longer arcs clear of them.

/** What stands in a column: a box, or the lane of an arc that passes. */
export interface Stop { column: number; /** Half of its height. */ half: number; lane: boolean; order: number; y: number; left: Stop[]; right: Stop[] }

export const stopIn = (column: number, half: number, lane = false): Stop => ({ column, half, lane, order: 0, y: 0, left: [], right: [] });
/** `a` stands in the column just left of `b`'s. */
export function joinStops(a: Stop, b: Stop): void { a.right.push(b); b.left.push(a); }

/** How far a lane keeps from the next lane, and from a box. */
const LANE_ROOM = 14, BOX_ROOM = 24;
/** Passes over all columns, for the order in them and for the heights. */
const ORDER_PASSES = 6, HEIGHT_PASSES = 12;
/** A graph of more joins than this is ordered without counting its crossings. */
const MOST_COUNTED = 6000;

function crossings(columns: readonly (readonly Stop[])[]): number {
  let found = 0;
  for (const column of columns.slice(0, -1)) {
    const ends = column.flatMap((stop) => stop.right.map(({ order }) => order).sort((a, b) => a - b)), size = 1 + ends.reduce((most, end) => Math.max(most, end), 0), tree = new Int32Array(size + 1);
    // Of the joins above, those that end below this one cross it.
    ends.forEach((end, before) => {
      let above = 0;
      for (let at = end + 1; at > 0; at -= at & -at) above += tree[at];
      found += before - above;
      for (let at = end + 1; at <= size; at += at & -at) tree[at] += 1;
    });
  }
  return found;
}

/** Orders each column by where its neighbours stand, back and forth, and keeps the order in which the fewest joins cross. */
function orderColumns(columns: Stop[][]): void {
  const number = (column: Stop[]) => column.forEach((stop, at) => { stop.order = at; });
  columns.forEach(number);
  const counted = columns.reduce((sum, column) => sum + column.reduce((own, stop) => own + stop.right.length, 0), 0) <= MOST_COUNTED;
  let best = columns.map((column) => [...column]), fewest = counted ? crossings(columns) : Infinity;
  const middle = (stop: Stop, side: "left" | "right") => stop[side].length ? stop[side].reduce((sum, { order }) => sum + order, 0) / stop[side].length : stop.order;
  const sort = (column: Stop[], side: "left" | "right") => {
    const at = new Map(column.map((stop) => [stop, middle(stop, side)]));
    column.sort((a, b) => at.get(a)! - at.get(b)!);
    number(column);
  };
  for (let pass = 0; pass < ORDER_PASSES && fewest > 0; pass += 1) {
    for (const column of columns.slice(1)) sort(column, "left");
    for (const column of columns.slice(0, -1).reverse()) sort(column, "right");
    const now = counted ? crossings(columns) : -Infinity;
    if (now < fewest) { fewest = counted ? now : Infinity; best = columns.map((column) => [...column]); }
  }
  best.forEach((column, at) => { columns[at] = column; number(column); });
}

/** An arc's lanes are kept straight before boxes are moved level with each other. */
const pull = (a: Stop, b: Stop) => a.lane && b.lane ? 8 : a.lane || b.lane ? 2 : 1;

/**
 * Round LM-C258: gives every stop its height: level with its neighbours where there is room, in the order that crosses least. The nets
 * drew every arc that passes a column as a curve below the whole net, each deeper than the last: the help desk's net was three times
 * as high as its boxes, and its arcs left the panel at the bottom to come back somewhere else.
 */
export function placeInColumns(columns: Stop[][], rowHeight: number): void {
  orderColumns(columns);
  const apart = (a: Stop, b: Stop) => a.lane && b.lane ? LANE_ROOM : a.lane || b.lane ? a.half + b.half + BOX_ROOM : Math.max(rowHeight, a.half + b.half + BOX_ROOM);
  for (const column of columns) {
    let y = 0;
    column.forEach((stop, at) => { y += at ? apart(column[at - 1], stop) : 0; stop.y = y; });
    for (const stop of column) stop.y -= y / 2;
  }
  /** As near to where its neighbours want each stop as the stops of the column leave room for (least squares; neighbours in the way move together). */
  const settle = (column: Stop[], sides: readonly ("left" | "right")[]) => {
    const groups: { from: number; weight: number; mean: number }[] = [], offsets: number[] = [];
    column.forEach((stop, at) => {
      offsets.push(at ? offsets[at - 1] + apart(column[at - 1], stop) : 0);
      let weight = 0, sum = 0;
      for (const side of sides) for (const other of stop[side]) { const own = pull(stop, other); weight += own; sum += own * other.y; }
      if (!weight) { weight = 0.1; sum = weight * stop.y; }
      groups.push({ from: at, weight, mean: sum / weight - offsets[at] });
      while (groups.length > 1 && groups[groups.length - 2].mean > groups[groups.length - 1].mean) {
        const last = groups.pop()!, before = groups[groups.length - 1];
        before.mean = (before.mean * before.weight + last.mean * last.weight) / (before.weight + last.weight);
        before.weight += last.weight;
      }
    });
    groups.forEach(({ from, mean }, at) => { for (let own = from; own < (groups[at + 1]?.from ?? column.length); own += 1) column[own].y = mean + offsets[own]; });
  };
  for (let pass = 0; pass < HEIGHT_PASSES; pass += 1) {
    const last = pass === HEIGHT_PASSES - 1;
    for (const column of columns.slice(1)) settle(column, last ? ["left", "right"] : ["left"]);
    for (const column of columns.slice(0, -1).reverse()) settle(column, last ? ["left", "right"] : ["right"]);
  }
}
