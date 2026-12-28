// Round LM-C259: a net from left to right that is too long to be read whole goes on in further rows, as a text does. A net of
// twenty steps opened on its first six, in a line a tenth as high as its panel.

/** A column of the net: what stands and passes in it, and how many arcs come from a column before it to it or one after it. */
export interface NetColumn { left: number; right: number; top: number; bottom: number; crossing: number }

/** Where one arc goes from the end of a row to the start of the next: out to `right`, along `gutter`, and in from `left`. */
export interface Bend { right: number; gutter: number; left: number }

export interface NetRows {
  /** How far each column is moved. */
  shift: { dx: number; dy: number }[];
  /** The columns the second and later rows begin with. */
  starts: number[];
  /** The way of the arc that lies `place`th from the bottom, of those that come to the row beginning with `start`. */
  bend(start: number, place: number): Bend;
  height: number;
}

/** Between a row and the first arc that goes round its end, and between two such arcs. */
const ROOM = 26, BESIDE = 9;
/** More arcs than this from one row to the next are harder to follow than a long line. */
const MOST_CROSSING = 8;
/** How many px of height each arc between two rows is worth, a further row, and a row's empty part, by its share. */
const CROSSED = 14, ROW = 30, EMPTY = 90;
const MOST_ROWS = 12;

const bundle = (crossing: number) => ROOM + Math.max(0, crossing - 1) * BESIDE;

/** The net's columns in rows at most `width` wide, with the fewest arcs from one to the next and as low as it can be; null where it cannot be done. */
export function netRows(columns: readonly NetColumn[], width: number): NetRows | null {
  const count = columns.length;
  if (count < 4) return null;
  const long = (from: number, to: number) => columns[to - 1].right - columns[from].left + (from ? bundle(columns[from].crossing) : 0) + (to < count ? bundle(columns[to].crossing) : 0);
  // The best rows for the columns up to each one, from those for the columns before its row.
  const best: ({ cost: number; from: number; rows: number } | null)[] = [{ cost: 0, from: 0, rows: 0 }, ...columns.map(() => null)];
  for (let to = 2; to <= count; to += 1) {
    if (to < count && columns[to].crossing > MOST_CROSSING) continue;
    let top = Infinity, bottom = -Infinity;
    for (let from = to - 1; from >= 0; from -= 1) {
      top = Math.min(top, columns[from].top); bottom = Math.max(bottom, columns[from].bottom);
      const own = long(from, to), before = best[from];
      if (columns[to - 1].right - columns[from].left > width) break;
      // A row holds two columns at least.
      if (own > width || !before || to - from < 2 || before.rows >= MOST_ROWS) continue;
      const crossing = from ? columns[from].crossing : 0, cost = before.cost + bottom - top + ROW + EMPTY * (1 - own / width) ** 2 + (from ? ROOM + bundle(crossing) + CROSSED * crossing : 0);
      const known = best[to];
      if (!known || cost < known.cost) best[to] = { cost, from, rows: before.rows + 1 };
    }
  }
  const last = best[count];
  if (!last || last.rows < 2) return null;
  const starts: number[] = [];
  for (let at = last.from; at > 0; at = best[at]!.from) starts.unshift(at);
  const shift: NetRows["shift"] = [], ends: { right: number; bottom: number; left: number }[] = [];
  let low = columns[0].top, height = 0;
  [0, ...starts].forEach((from, row) => {
    const own = columns.slice(from, starts[row] ?? count), top = Math.min(...own.map((column) => column.top)), bottom = Math.max(...own.map((column) => column.bottom));
    const left = columns[0].left + (from ? bundle(columns[from].crossing) : 0), dx = left - own[0].left;
    if (from) low += ROOM + bundle(columns[from].crossing);
    const dy = low - top;
    for (let at = 0; at < own.length; at += 1) shift.push({ dx, dy });
    low = bottom + dy;
    ends.push({ right: own[own.length - 1].right + dx, bottom: low, left });
    height = low - columns[0].top;
  });
  return {
    shift, starts, height,
    // The lowest goes round next to the row and comes in outermost, so that they lie in each other and keep their order.
    bend: (start, place) => {
      const row = starts.indexOf(start), before = ends[row], own = ends[row + 1];
      return { right: before.right + ROOM + place * BESIDE, gutter: before.bottom + ROOM + place * BESIDE, left: own.left - ROOM - (columns[start].crossing - 1 - place) * BESIDE };
    },
  };
}

/** How round the turns of a bend are. */
const TURN = 9;
/** A path on from `from` round the bend to `to`, the other way for an arc that goes back; level at both ends. */
export function bendPath(from: { x: number; y: number }, to: { x: number; y: number }, { right, gutter, left }: Bend, forward: boolean): string {
  const [out, into] = forward ? [right, left] : [left, right], points = [from, { x: out, y: from.y }, { x: out, y: gutter }, { x: into, y: gutter }, { x: into, y: to.y }, to];
  let path = "";
  for (let at = 1; at < points.length - 1; at += 1) {
    const [before, turn, after] = [points[at - 1], points[at], points[at + 1]], long = (a: { x: number; y: number }) => Math.abs(a.x - turn.x) + Math.abs(a.y - turn.y), round = Math.min(TURN, long(before) / 2, long(after) / 2);
    const toward = (a: { x: number; y: number }) => { const far = long(a) || 1; return `${turn.x + (a.x - turn.x) * round / far} ${turn.y + (a.y - turn.y) * round / far}`; };
    path += ` L ${toward(before)} Q ${turn.x} ${turn.y}, ${toward(after)}`;
  }
  return `${path} L ${to.x} ${to.y}`;
}
