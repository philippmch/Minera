// Round RM: a process drawn in a program for pictures (draw.io, Visio, PowerPoint, Mermaid) read as a process.
//
// Few companies draw in BPMN. Their processes stand in Visio files, on slides and in draw.io pages: boxes, diamonds and arrows
// that mean a process to whoever looks at them and nothing to a program. Each reader (drawio-file.ts, visio-file.ts,
// slide-drawing.ts, mermaid-file.ts) gives the boxes and lines of a page; what they mean is worked out here, the same for all:
// which box an arrow that ends beside it belongs to, which rectangle is a lane, that "Ja" beside an arrow is its name. The result
// is written as BPMN, so that everything Minera does with a drawing it does with these.
import { isBeginOrEnd, type BpmnKind, type Box } from "./bpmn-file";
import { anyWaysPaired, type PartNode } from "./parallel-parts";
import { nameLines } from "./layout";
import { xmlEscape } from "./sheet-export";

export interface Point { x: number; y: number; }
/** `frame`: a lane, pool or container; `text`: words without a box; `paper`: a document; `bar`: the thick line of a fork; `link`: goes on elsewhere on the page. */
export type SketchShape = "box" | "diamond" | "round" | "hexagon" | "frame" | "text" | "note" | "paper" | "store" | "bar" | "link" | "picture";
export interface SketchBox extends Box {
  id: string;
  text: string;
  shape: SketchShape;
  /** What the drawing itself says it is, where it is drawn with BPMN's own shapes. */
  bpmn?: { kind: BpmnKind; element: string; sign?: string; repeats?: boolean; interrupting?: boolean; time?: string };
  /** Of a frame: its name stands at the left, turned. */
  across?: boolean;
  /** Of what has no place on a page: the frame it stands in. */
  within?: string;
}
export interface SketchLine {
  id: string;
  /** What it is tied to, by id: a box, or another line. */
  from?: string; to?: string;
  /** Its way, from its first end to its last; only its ends where the program finds the way itself. */
  points: readonly Point[];
  text: string;
  label?: Point;
  dashed?: boolean;
  /** At which end an arrow is drawn; neither where the file does not say. */
  arrow: { start: boolean; end: boolean };
  kind?: "message" | "note";
}
export interface Sketch { name: string; boxes: SketchBox[]; lines: SketchLine[]; /** Nothing has a place on the page. */ unplaced?: boolean; }

const plain = (text: string) => text.replace(/\s+/g, " ").trim();
const right = ({ x, w }: Box) => x + w, below = ({ y, h }: Box) => y + h, middle = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 });
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
/** How far a point is from a box; 0 within it. */
const toBox = (box: Box, { x, y }: Point) => Math.hypot(Math.max(0, box.x - x, x - right(box)), Math.max(0, box.y - y, y - below(box)));
const between = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - right(b), b.x - right(a)), Math.max(0, a.y - below(b), b.y - below(a)));
/** Where on a way a point comes nearest: how far off, and how far along (0 to 1). */
function toWay(points: readonly Point[], { x, y }: Point): { off: number; along: number } {
  const lengths = points.slice(1).map((point, at) => Math.hypot(point.x - points[at].x, point.y - points[at].y)), all = lengths.reduce((sum, own) => sum + own, 0);
  let best = { off: Infinity, along: 0 }, gone = 0;
  lengths.forEach((length, at) => {
    const a = points[at], b = points[at + 1], part = length ? Math.min(1, Math.max(0, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length ** 2)) : 0, off = Math.hypot(x - a.x - part * (b.x - a.x), y - a.y - part * (b.y - a.y));
    if (off < best.off) best = { off, along: all ? (gone + part * length) / all : 0 };
    gone += length;
  });
  return best;
}
/** Whether a box stands in another that is clearly larger. */
const inside = (box: Box, frame: Box, give = 0) => box.w * box.h < 0.6 * frame.w * frame.h && box.x >= frame.x - give && box.y >= frame.y - give && right(box) <= right(frame) + give && below(box) <= below(frame) + give;
const holds = (frame: Box, box: Box) => { const at = middle(box); return box.w * box.h < 0.6 * frame.w * frame.h && at.x > frame.x && at.x < right(frame) && at.y > frame.y && at.y < below(frame); };

/** Signs in a circle or diamond: of BPMN, and of the event-driven process chains drawn with ARIS and Visio. */
const SIGN: [RegExp, BpmnKind, string][] = [[/^(?:x|×|✕|xor|⊕|exor)$/i, "exclusive", "exclusiveGateway"], [/^(?:\+|∧|⋀|&|and|und)$/i, "parallel", "parallelGateway"], [/^(?:o|○|∨|⋁|v|or|oder)$/i, "inclusive", "inclusiveGateway"]];
interface Node { box: SketchBox; kind: BpmnKind; element: string; name: string; sign?: string; repeats?: boolean; interrupting?: boolean; time?: string; on?: string; /** A diamond that names a piece of work ("Approval") and asks nothing. */ step?: boolean; }
interface Flow { id: string; from: string; to: string; name: string; label?: Point; points: Point[]; /** Not drawn: leads to a choice nobody drew. */ unseen?: boolean; }
interface Link { id: string; from: string; to: string; name: string; points: Point[]; message: boolean; }
interface Page { name: string; nodes: Map<string, Node>; flows: Flow[]; links: Link[]; frames: SketchBox[]; notes: SketchBox[]; things: SketchBox[]; unplaced: boolean; }

/** An arrow across and down from one box to another whose way the file leaves open: past the other boxes, with few bends, and from a side no other arrow has (`busy`). */
function wayBetween(a: Box, b: Box, others: readonly Box[], usual: number, busy: (box: Box, side: number) => boolean): { points: Point[]; sides: [number, number] } {
  const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const, stub = 0.3 * usual, at = (box: Box, [x, y]: readonly [number, number]): Point => ({ x: box.x + box.w * (1 + x) / 2, y: box.y + box.h * (1 + y) / 2 });
  const crosses = (p: Point, q: Point, { x, y, w, h }: Box) => { const give = 0.05 * usual; return Math.max(p.x, q.x) > x + give && Math.min(p.x, q.x) < x + w - give && Math.max(p.y, q.y) > y + give && Math.min(p.y, q.y) < y + h - give; };
  let best: { points: Point[]; sides: [number, number] } | undefined, least = Infinity;
  sides.forEach((out, from) => sides.forEach((into, to) => {
    const start = at(a, out), end = at(b, into), s = { x: start.x + out[0] * stub, y: start.y + out[1] * stub }, e = { x: end.x + into[0] * stub, y: end.y + into[1] * stub }, x = (s.x + e.x) / 2, y = (s.y + e.y) / 2;
    for (const between of [[{ x: e.x, y: s.y }], [{ x: s.x, y: e.y }], [{ x, y: s.y }, { x, y: e.y }], [{ x: s.x, y }, { x: e.x, y }]]) {
      const every = [start, s, ...between, e, end].filter((point, index, all) => !index || Math.abs(point.x - all[index - 1].x) >= 0.5 || Math.abs(point.y - all[index - 1].y) >= 0.5), points = every.filter((point, index) => { const before = every[index - 1], after = every[index + 1]; return !before || !after || !(Math.abs(before.x - point.x) < 0.5 && Math.abs(after.x - point.x) < 0.5 || Math.abs(before.y - point.y) < 0.5 && Math.abs(after.y - point.y) < 0.5); });
      let cost = 0;
      for (let index = 1; index < every.length; index++) { const p = every[index - 1], q = every[index]; cost += Math.abs(p.x - q.x) + Math.abs(p.y - q.y); for (const box of [a, b, ...others]) if (crosses(p, q, box)) cost += 20 * usual; }
      for (let index = 2; index < every.length; index++) { const [p, q, r] = [every[index - 2], every[index - 1], every[index]]; if ((q.x - p.x) * (r.x - q.x) < 0 || (q.y - p.y) * (r.y - q.y) < 0) cost += 20 * usual; }
      cost += (points.length - 2) * 0.8 * usual + (busy(a, from) ? 2.5 * usual : 0) + (busy(b, to) ? 1.2 * usual : 0);
      if (cost < least - 0.01) { least = cost; best = { points, sides: [from, to] }; }
    }
  }));
  return best!;
}
/** The shortest such way, as a program draws it that does not look what stands there. */
function straightWay(a: Box, b: Box): Point[] {
  const from = middle(a), to = middle(b), apartX = b.x >= right(a) || a.x >= right(b), apartY = b.y >= below(a) || a.y >= below(b), side = (box: Box, x: number, y: number): Point => ({ x: x < 0 ? box.x : x > 0 ? right(box) : box.x + box.w / 2, y: y < 0 ? box.y : y > 0 ? below(box) : box.y + box.h / 2 });
  if (apartX && (!apartY || Math.abs(to.x - from.x) - (a.w + b.w) / 2 >= Math.abs(to.y - from.y) - (a.h + b.h) / 2)) { const own = Math.sign(to.x - from.x), start = side(a, own, 0), end = side(b, -own, 0), x = (start.x + end.x) / 2; return Math.abs(start.y - end.y) < 1 ? [start, end] : [start, { x, y: start.y }, { x, y: end.y }, end]; }
  const own = Math.sign(to.y - from.y) || 1, start = side(a, 0, own), end = side(b, 0, -own), y = (start.y + end.y) / 2;
  return Math.abs(start.x - end.x) < 1 ? [start, end] : [start, { x: start.x, y }, { x: end.x, y }, end];
}
/** Where the line from a box's middle to `to` leaves it. */
function edgeOf(box: Box, to: Point, diamond: boolean): Point {
  const from = middle(box), dx = to.x - from.x, dy = to.y - from.y;
  if (!dx && !dy) return from;
  const part = diamond ? 1 / (Math.abs(dx) / (box.w / 2 || 1) + Math.abs(dy) / (box.h / 2 || 1)) : Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity);
  return { x: from.x + dx * Math.min(1, part), y: from.y + dy * Math.min(1, part) };
}

/** What the boxes and lines of a page mean; null where no arrow leads from one step to another. */
function readPage({ name, boxes: drawn, lines: all, unplaced = false }: Sketch): Page | null {
  const boxes = drawn.map((box) => ({ ...box, text: plain(box.text) })), byId = new Map(boxes.map((box) => [box.id, box])), lineOf = new Map(all.map((line) => [line.id, line]));
  const usual = median(boxes.filter(({ shape, h }) => shape !== "frame" && shape !== "text" && h > 0).map(({ h }) => h)) || 40, near = Math.max(0.3 * usual, 1e-6);
  // A large rectangle others stand in is a frame, whatever it was drawn as.
  if (!unplaced) for (const box of boxes) if (/^(?:box|round|picture)$/.test(box.shape) && !box.bpmn && boxes.filter((other) => other !== box && other.shape !== "text" && other.shape !== "frame" && inside(other, box, 0.05 * usual)).length > 1) box.shape = "frame";
  // So is one like it above, below or beside it that holds a single step, or none.
  const alike = (a: number, b: number) => Math.abs(a - b) <= 0.2 * usual, tiedTo = new Set(all.flatMap(({ from, to }) => [from, to]));
  if (!unplaced) for (const frame of boxes.filter(({ shape }) => shape === "frame")) for (const box of boxes) if (box.shape === "box" && !box.bpmn && !box.text && !tiedTo.has(box.id) && (alike(box.x, frame.x) && alike(box.w, frame.w) && box.h >= 1.3 * usual || alike(box.y, frame.y) && alike(box.h, frame.h) && box.w >= 1.3 * usual)) box.shape = "frame";
  const frames = boxes.filter(({ shape }) => shape === "frame"), touchable = boxes.filter(({ shape, text }) => shape !== "frame" && (shape !== "text" || text));

  // 1. What each line is tied to. Many arrows only end near a box; some end on another arrow.
  const ends = new Map<string, { from?: string; to?: string }>();
  const nearest = (at: Point | undefined, not: string | undefined, give: number): string | undefined => {
    if (!at || unplaced) return undefined;
    let best: SketchBox | undefined, off = Infinity;
    for (const box of touchable) { const own = toBox(box, at) + (box.shape === "text" ? 0.15 * usual : 0); if (box.id !== not && own <= give && (own < off || own === off && best && box.w * box.h < best.w * best.h)) { best = box; off = own; } }
    return best?.id;
  };
  const tied = (id: string | undefined) => id !== undefined && (byId.has(id) || lineOf.has(id)) ? id : undefined;
  for (const line of all) {
    const first = line.points[0], last = line.points.length > 1 ? line.points.at(-1) : undefined;
    let from = tied(line.from), to = tied(line.to);
    from ??= nearest(first, to, near);
    to ??= nearest(last, from, near);
    const onLine = (at: Point | undefined) => at && all.find((other) => other !== line && other.points.length > 1 && toWay(other.points, at).off <= near / 2)?.id;
    from ??= onLine(first);
    to ??= onLine(last);
    // Farther off only where the other end is sure.
    if (from !== undefined && to === undefined) to = nearest(last, from, 1.2 * usual);
    if (to !== undefined && from === undefined) from = nearest(first, to, 1.2 * usual);
    ends.set(line.id, { from, to });
  }
  /** The box an end belongs to: a line that runs into another goes where that one goes. */
  const boxAt = (id: string | undefined, end: "from" | "to", come = 0): string | undefined => id === undefined || byId.has(id) ? id : come > 9 ? undefined : boxAt(ends.get(id)?.[lineOf.get(id)!.arrow.start && !lineOf.get(id)!.arrow.end ? end === "from" ? "to" : "from" : end], end, come + 1);
  interface Tie { line: SketchLine; from: string; to: string; }
  let ties: Tie[] = all.flatMap((line) => {
    const own = ends.get(line.id)!, turned = line.arrow.start && !line.arrow.end, from = boxAt(turned ? own.to : own.from, "from"), to = boxAt(turned ? own.from : own.to, "to"), points = turned ? [...line.points].reverse() : line.points;
    if (from === undefined || to === undefined || from === to && line.points.length < 3) return [];
    const one = { line: { ...line, points }, from, to };
    return line.arrow.start && line.arrow.end ? [one, { line: { ...line, id: `${line.id}~`, text: "", points: [...points].reverse() }, from: to, to: from }] : [one];
  });

  // 2. A frame with an arrow of its own stands for what is in it: into its first step, out of its last.
  const frameOf = (box: SketchBox) => box.within !== undefined ? frames.filter(({ id }) => id === box.within) : unplaced ? [] : frames.filter((frame) => frame !== box && holds(frame, box)).sort((a, b) => a.w * a.h - b.w * b.h);
  const around = new Map(boxes.map((box) => [box.id, frameOf(box).map(({ id }) => id)]));
  const within = (id: string, frame: string): boolean => (around.get(id) ?? []).some((own) => own === frame || unplaced && within(own, frame));
  const isFrame = (id: string) => byId.get(id)?.shape === "frame";
  if (ties.some(({ from, to }) => isFrame(from) || isFrame(to))) {
    const own = ties.filter(({ from, to }) => !isFrame(from) && !isFrame(to)), into = new Set(own.map(({ to }) => to)), out = new Set(own.map(({ from }) => from));
    const steps = boxes.filter(({ id, shape }) => shape !== "frame" && shape !== "text" && shape !== "note" && (into.has(id) || out.has(id)));
    ties = ties.flatMap((tie) => {
      const from = isFrame(tie.from) ? steps.filter(({ id }) => within(id, tie.from) && !out.has(id)) : [byId.get(tie.from)!], to = isFrame(tie.to) ? steps.filter(({ id }) => within(id, tie.to) && !into.has(id)) : [byId.get(tie.to)!];
      return from.length === 1 && to.length === 1 ? [{ ...tie, from: from[0].id, to: to[0].id }] : [];
    });
  }

  // 3. Remarks and papers are tied to steps, not come through; a paper with an arrow in and one out is a step.
  const count = (side: "from" | "to", id: string) => ties.filter((tie) => tie[side] === id).length;
  const aside = new Set(boxes.filter(({ id, shape }) => shape === "note" || shape === "store" || shape === "picture" || shape === "text" && !(count("from", id) && count("to", id)) || shape === "paper" && !(count("from", id) && count("to", id))).map(({ id }) => id));
  const headless = ({ line: { arrow } }: Tie) => !arrow.start && !arrow.end, bare = ties.filter(headless).length, heads = 3 * bare <= ties.length - bare;
  // Among arrows a line without a head to what nothing else leads to says who does the step, or with what. The first or last step of the process it may be, too.
  if (heads) for (const tie of ties.filter(headless)) for (const [id, other, side] of [[tie.from, tie.to, "to"], [tie.to, tie.from, "from"]] as const) {
    const box = byId.get(id)!;
    if (count("from", id) + count("to", id) === 1 && !box.bpmn && !isBeginOrEnd(box.text) && (box.shape !== "box" || count(side, other) > 1)) aside.add(id);
  }
  const flowing = ties.filter(({ line, from, to }) => line.kind === undefined && !aside.has(from) && !aside.has(to)), loose = ties.filter((tie) => !flowing.includes(tie));
  if (!flowing.length) return null;
  const met = new Set(flowing.flatMap(({ from, to }) => [from, to])), touched = new Set(ties.flatMap(({ from, to }) => [from, to]));
  const has = new Map<string, { into: number; out: number }>([...met].map((id) => [id, { into: count("to", id), out: count("from", id) }]));
  for (const { from, to } of loose) for (const [id, side] of [[from, "out"], [to, "into"]] as const) { const own = has.get(id); if (own) own[side]--; }

  // 4. What each box is.
  const nodes = new Map<string, Node>(), ownShapes = boxes.some(({ bpmn }) => bpmn);
  for (const box of boxes) {
    if (box.shape === "frame" || aside.has(box.id) || !box.bpmn && !met.has(box.id)) continue;
    const { into, out } = has.get(box.id) ?? { into: 0, out: 0 }, { text, shape } = box, sign = SIGN.find(([words]) => words.test(text)), make = (kind: BpmnKind, element: string, more: Partial<Node> = {}): void => void nodes.set(box.id, { box, kind, element, name: text, ...more });
    if (box.bpmn) { const { kind, element, ...more } = box.bpmn, gate = /Gateway$/.test(element); make(kind, element, { ...more, ...(gate && sign ? { name: "" } : {}) }); }
    else if (shape === "diamond" || shape === "round" && sign && into + out > 2) {
      if (sign) make(sign[1], sign[2], { name: "" });
      // "Approval" with "approved" and "rejected" on its arrows is a step and a choice in one.
      else make("exclusive", "exclusiveGateway", text && !/[?？<>≤≥=\d]/.test(text) && into > 0 && out > 1 ? { step: true } : {});
    } else if (shape === "bar") make("parallel", "parallelGateway", { name: "" });
    else if (shape === "link" && text) make("event", "intermediateThrowEvent", { sign: "link" });
    else if (shape === "round" && !into) make("start", "startEvent");
    else if (shape === "round" && !out) make("end", "endEvent");
    else if (isBeginOrEnd(text) && (!into || !out)) make(into ? "end" : "start", into ? "endEvent" : "startEvent");
    // Small circles with the same letter in them: the arrow goes on at the other one.
    else if (shape === "round" && text.length <= 3) make("event", "intermediateThrowEvent", text ? { sign: "link" } : {});
    else if (shape === "hexagon") make(into && out ? "event" : into ? "end" : "start", into && out ? "intermediateThrowEvent" : into ? "endEvent" : "startEvent");
    else make("task", "task");
  }
  for (const [id, node] of nodes) if (node.kind === "start" && node.box.shape === "round" && node.name.length <= 3 && node.name && !node.box.bpmn && [...nodes].some(([other, own]) => other !== id && own.name === node.name && own.box.shape === "round")) for (const own of nodes.values()) if (own.name === node.name && own.box.shape === "round") Object.assign(own, { kind: "event", element: "intermediateThrowEvent", sign: "link" });
  // An event drawn over a step's edge hangs on it.
  if (!unplaced) for (const [id, node] of nodes) if (/^(?:start|event)$/.test(node.kind) && node.sign !== "link" && !has.get(id)?.into && has.get(id)?.out) {
    const at = middle(node.box), on = [...nodes].find(([other, { kind, box }]) => other !== id && (kind === "task" || kind === "subprocess") && box.w * box.h > 1.5 * node.box.w * node.box.h && toBox(box, at) <= 0.2 * node.box.h && Math.min(at.x - box.x, right(box) - at.x, at.y - box.y, below(box) - at.y) <= 0.3 * node.box.h);
    if (on) Object.assign(node, { kind: "boundary", element: "boundaryEvent", on: on[0] });
  }

  // 5. The ways, and the words that stand beside an arrow without being its name.
  const leaves = new Map<string, number>();
  for (const { from } of flowing) leaves.set(from, (leaves.get(from) ?? 0) + 1);
  const solid = boxes.filter(({ shape, text }) => shape !== "frame" && (shape !== "text" || text)), used = new Map<Box, number>();
  const way = ({ line, from, to }: Tie): Point[] => {
    if (unplaced) return [];
    const a = byId.get(from)!, b = byId.get(to)!, points = [...line.points];
    if (points.length < 2) {
      const busy = (box: Box, side: number) => (used.get(box) ?? 0) & 1 << side ? true : false, own = wayBetween(a, b, solid.filter((box) => box !== a && box !== b), usual, busy);
      [a, b].forEach((box, index) => used.set(box, (used.get(box) ?? 0) | 1 << own.sides[index]));
      return own.points;
    }
    // An arrow into another arrow is drawn on to where that one leads.
    if (toBox(b, points.at(-1)!) > 1.2 * usual) points.push(edgeOf(b, points.at(-1)!, b.shape === "diamond"));
    if (toBox(a, points[0]) > 1.2 * usual) points.unshift(edgeOf(a, points[0], a.shape === "diamond"));
    return points;
  };
  const flows: Flow[] = flowing.filter(({ from, to }) => nodes.has(from) && nodes.has(to)).map((tie) => ({ id: tie.line.id, from: tie.from, to: tie.to, name: plain(tie.line.text), ...(tie.line.label ? { label: tie.line.label } : {}), points: way(tie) }));
  const taken = new Set<string>();
  const texts = boxes.filter(({ id, shape, text }) => shape === "text" && text && !touched.has(id));
  // Words stand where the program drew the arrow, which need not be the way found for it here.
  const drawnWays = new Map(unplaced ? [] : flowing.filter(({ line }) => line.points.length < 2).map(({ line, from, to }) => [line.id, straightWay(byId.get(from)!, byId.get(to)!)]));
  const pairs = unplaced ? [] : texts.filter(({ text }) => text.length <= 40).flatMap((box) => flows.filter(({ from, name: own }) => !own && (leaves.get(from) ?? 0) > 1).flatMap((flow) => {
    const points = drawnWays.get(flow.id) ?? flow.points, { off, along } = toWay(points, middle(box)), gap = Math.max(0, off - Math.min(box.w, box.h) / 2), wide = Math.min(...points.slice(1).map((point, at) => { const a = points[at], left = Math.min(a.x, point.x), top = Math.min(a.y, point.y); return between(box, { x: left, y: top, w: Math.abs(a.x - point.x), h: Math.abs(a.y - point.y) }); }));
    return Math.min(gap, wide) <= 0.45 * usual ? [{ box, flow, far: Math.min(gap, wide) + 0.4 * usual * along }] : [];
  })).sort((a, b) => a.far - b.far);
  for (const from of new Set(pairs.map(({ flow }) => flow.from))) {
    // The arrows of one diamond are named together: as many as can be, and then as near as can be.
    const on = [...new Set(pairs.filter(({ flow }) => flow.from === from).map(({ flow }) => flow))].slice(0, 6);
    let best: { found: typeof pairs; far: number } = { found: [], far: 0 };
    const look = (index: number, found: typeof pairs, far: number): void => {
      if (index === on.length) { if (found.length > best.found.length || found.length === best.found.length && far < best.far) best = { found, far }; return; }
      for (const pair of pairs.filter(({ flow }) => flow === on[index]).slice(0, 4)) if (!taken.has(pair.box.id) && !found.some(({ box }) => box === pair.box)) look(index + 1, [...found, pair], far + pair.far);
      look(index + 1, found, far);
    };
    look(0, [], 0);
    // One word that could as well be the name of the other arrow is left as a remark: a wrong "no" is worse than none.
    const unnamed = on.filter((flow) => !best.found.some((pair) => pair.flow === flow)), unclear = ({ box, far }: (typeof pairs)[number]) => pairs.some((pair) => pair.box === box && unnamed.includes(pair.flow) && pair.far < 1.5 * far + 0.1 * usual);
    for (const { box, flow } of best.found.filter((pair) => !unclear(pair))) { taken.add(box.id); flow.name = box.text; flow.label = middle(box); const own = drawnWays.get(flow.id); if (own && toWay(flow.points, middle(box)).off > toWay(own, middle(box)).off + 0.3 * usual) flow.points = own; }
  }

  // 6. The names of lanes: their own, or words in a box or none at their head.
  for (const frame of frames) {
    if (frame.text || unplaced) continue;
    const heads = boxes.filter((box) => box.text && !taken.has(box.id) && !touched.has(box.id) && box.shape !== "frame" && (holds(frame, box) || between(frame, box) <= 0.2 * usual && (box.h >= 0.7 * frame.h && box.h <= 1.1 * frame.h && middle(box).y > frame.y && middle(box).y < below(frame) || box.w >= 0.7 * frame.w && box.w <= 1.1 * frame.w && middle(box).x > frame.x && middle(box).x < right(frame))) && frameOf(box).every((own) => own === frame || !holds(frame, own)));
    const head = heads.map((box) => ({ box, off: Math.min(Math.max(0, middle(box).x - frame.x - box.w / 2), Math.max(0, middle(box).y - frame.y - box.h / 2)) })).filter(({ off }) => off <= 0.6 * usual).sort((a, b) => a.off - b.off)[0]?.box;
    if (head) { frame.text = head.text; taken.add(head.id); }
  }

  // 7. Several arrows out of a box with nothing written on them: which of them are gone the drawing leaves open.
  if (!ownShapes) for (const [id, node] of [...nodes]) {
    const on = flows.filter(({ from }) => from === id);
    if (node.kind !== "task" && node.kind !== "start" && !(node.kind === "event" && !node.sign) || on.length < 2 || on.filter(({ name: own }) => own).length >= on.length - 1) continue;
    const choice = `${id}-ways`;
    nodes.set(choice, { box: { ...node.box, w: 0, h: 0, text: "" }, kind: "inclusive", element: "inclusiveGateway", name: "" });
    for (const flow of on) flow.from = choice;
    flows.push({ id: `${choice}-in`, from: id, to: choice, name: "", points: [], unseen: true });
  }

  // Where they do not come together again, one is gone at a time; where they do, that place is a gate too.
  let joins = 0;
  const paired = anyWaysPaired({ nodes: [...nodes].map(([id, { kind, element, name: own, on }]): PartNode => ({ id, kind, element, name: own, on: on ?? null, within: null, process: "", sign: null, interrupting: true, repeats: false, byEvent: false, adHoc: false })), flows, begins: [], fork: null }, () => `ways-${++joins}`);
  for (const { id, kind, element } of paired.nodes) { const own = nodes.get(id); if (own) Object.assign(own, { kind, element }); else nodes.set(id, { box: { id, shape: "diamond", text: "", x: 0, y: 0, w: 0, h: 0 }, kind, element, name: "" }); }
  const ways = paired.flows.map((flow, index): Flow => "points" in flow ? flow as Flow : { ...flow, id: `ways-flow-${index}`, points: [], unseen: true });

  const papers = boxes.filter(({ id, shape }) => aside.has(id) && (shape === "paper" || shape === "store")), noted = boxes.filter((box) => box.text && !taken.has(box.id) && !nodes.has(box.id) && !papers.includes(box) && box.shape !== "frame" && box.shape !== "picture");
  const known = new Set([...nodes.keys(), ...papers.map(({ id }) => id), ...noted.map(({ id }) => id)]);
  const links = loose.filter(({ from, to }) => known.has(from) && known.has(to)).map((tie): Link => ({ id: tie.line.id, from: tie.from, to: tie.to, name: plain(tie.line.text), points: way(tie), message: tie.line.kind === "message" }));
  return { name: plain(name), nodes, flows: ways, links, frames: frames.filter(({ text }) => text), notes: noted, things: papers, unplaced };
}

/** The parts of a page nothing ties together: each is a process of its own. */
function partsOf({ nodes, flows }: Page): string[][] {
  const group = new Map([...nodes.keys()].map((id) => [id, id])), root = (id: string): string => { let own = id; while (group.get(own) !== own) own = group.get(own)!; return own; }, join = (a: string, b: string) => { group.set(root(a), root(b)); };
  for (const { from, to } of flows) join(from, to);
  for (const [id, { on, sign, name }] of nodes) { if (on !== undefined) join(id, on); if (sign === "link") for (const [other, own] of nodes) if (own.sign === "link" && own.name === name) join(id, other); }
  const parts = new Map<string, string[]>();
  for (const id of nodes.keys()) { const own = root(id), held = parts.get(own); if (held) held.push(id); else parts.set(own, [id]); }
  return [...parts.values()];
}

/** Visio and PowerPoint may tie an arrow to the middle of a shape: it is seen from edge to edge, its head outside the shape. */
function betweenShapes(points: readonly Point[], from: { box: Box; kind: string }, to: { box: Box; kind: string }): readonly Point[] {
  const cut = (way: readonly Point[], { box: { x, y, w, h }, kind }: { box: Box; kind: string }): readonly Point[] => {
    const cx = x + w / 2, cy = y + h / 2, within = (point: Point) => { const dx = Math.abs(point.x - cx) / (w / 2), dy = Math.abs(point.y - cy) / (h / 2); return kind === "task" || kind === "subprocess" || w > 1.4 * h && !GATEWAYS.test(kind) ? dx < 0.99 && dy < 0.99 : GATEWAYS.test(kind) ? dx + dy < 0.99 : Math.hypot(dx, dy) < 0.99; };
    if (!(w > 0 && h > 0) || !way.length || !within(way[0])) return way;
    const out = way.findIndex((point) => !within(point));
    if (out < 1) return way;
    let near = way[out - 1], far = way[out];
    for (let turn = 0; turn < 20; turn++) { const half = { x: (near.x + far.x) / 2, y: (near.y + far.y) / 2 }; if (within(half)) near = half; else far = half; }
    return [far, ...way.slice(out)];
  };
  return [...cut([...cut(points, from)].reverse(), to)].reverse();
}
const GATEWAYS = /^(?:exclusive|parallel|inclusive|events|complex)$/;

/** Letters of a name in a box this wide, as the picture writes them. */
const LETTER = 6.1;
const at = (value: number) => String(Math.round(value * 100) / 100);

/** The pages of a drawing as one BPMN file; null where none of them shows a process. */
export function sketchesAsBpmn(sketches: readonly Sketch[]): string | null {
  const processes: string[] = [], pools: string[] = [], planes: string[] = [];
  let made = 0;
  const fresh = (kind: string) => `${kind}_${++made}`;
  sketches.forEach((sketch) => {
    const page = readPage(sketch);
    if (!page) return;
    const { nodes, flows, links, frames, notes, things, unplaced } = page, ids = new Map<string, string>(), idOf = (id: string) => { let own = ids.get(id); if (own === undefined) ids.set(id, own = fresh("n")); return own; };
    const shapes: string[] = [], edges: string[] = [], bounds = ({ x, y, w, h }: Box) => `<dc:Bounds x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}"/>`;
    const shape = (id: string, box: Box, more = "", label = "") => { if (!unplaced && box.w > 0 && box.h > 0) shapes.push(`<bpmndi:BPMNShape id="${id}_s" bpmnElement="${id}"${more}>${bounds(box)}${label}</bpmndi:BPMNShape>`); };
    const labelAt = (name: string, { x, y }: Point) => { const lines = nameLines(name, (text) => text.length * LETTER, 90), w = Math.max(...lines.map((line) => line.length * LETTER)); return `<bpmndi:BPMNLabel>${bounds({ x: x - w / 2, y: y - lines.length * 6.5, w, h: lines.length * 13 })}</bpmndi:BPMNLabel>`; };
    const edge = (id: string, points: readonly Point[], name: string, label?: Point) => { if (!unplaced && points.length > 1) edges.push(`<bpmndi:BPMNEdge id="${id}_e" bpmnElement="${id}">${points.map(({ x, y }) => `<di:waypoint x="${at(x)}" y="${at(y)}"/>`).join("")}${name && label ? labelAt(name, label) : ""}</bpmndi:BPMNEdge>`); };
    // One step beside the process, "Legend" with its two boxes: no process of its own where there is a longer one.
    const named = (part: readonly string[]) => part.filter((id) => { const { kind, name } = nodes.get(id)!; return kind === "task" && name; }).length, parts = partsOf(page).sort((a, b) => named(b) - named(a)), whole = parts.filter((part, index) => !index || named(part) > 1 && named(part) * 4 >= named(parts[0]));
    // A frame that holds other frames, or all of one part and nothing of the others, is a pool; the others are lanes.
    const stands = (id: string, frame: SketchBox) => { const { box } = nodes.get(id)!; return unplaced ? frameChain(box, frames).includes(frame.id) : holds(frame, box); };
    const holdsFrame = (frame: SketchBox) => frames.some((other) => other !== frame && (unplaced ? other.within === frame.id : inside(other, frame, 0.02 * frame.h)));
    const partOf = new Map(whole.flatMap((part, index) => part.map((id) => [id, index] as const)));
    const pooled = new Map<number, SketchBox>();
    for (const frame of [...frames].sort((a, b) => b.w * b.h - a.w * a.h)) {
      const own = [...partOf].filter(([id]) => stands(id, frame)), first = own[0]?.[1];
      if (first === undefined || pooled.has(first) || own.some(([, index]) => index !== first)) continue;
      const all = whole[first].filter((id) => nodes.get(id)!.box.w > 0 || unplaced).length;
      if (own.filter(([id]) => nodes.get(id)!.box.w > 0 || unplaced).length === all && (holdsFrame(frame) || whole.length > 1)) pooled.set(first, frame);
    }
    const lanes = frames.filter((frame) => ![...pooled.values()].includes(frame) && !(holdsFrame(frame) && [...partOf.keys()].every((id) => stands(id, frame))));
    const across = (frame: SketchBox) => frame.across ?? frame.w >= frame.h, laneDrawn = new Set<SketchBox>();
    if (pooled.size || frames.length > lanes.length) for (const frame of frames) if (!lanes.includes(frame)) {
      const index = [...pooled].find(([, own]) => own === frame)?.[0], id = fresh("pool");
      pools.push(`<participant id="${id}" name="${xmlEscape(frame.text)}"${index === undefined ? "" : ` processRef="p_${processes.length + index + 1}"`}/>`);
      shape(id, frame, ` isHorizontal="${across(frame)}"`);
    }
    const start = processes.length;
    whole.forEach((part, index) => {
      const mine = new Set(part), process = `p_${start + index + 1}`, first = part.map((id) => nodes.get(id)!).find(({ name }) => name && !isBeginOrEnd(name))?.name ?? "", title = page.name || (sketches.length > 1 ? `Page ${sketches.indexOf(sketch) + 1}` : "");
      const own: string[] = [], held = new Map<SketchBox, string[]>();
      for (const id of part) { const lane = lanes.filter((frame) => stands(id, frame)).sort((a, b) => unplaced ? frameChain(nodes.get(id)!.box, frames).indexOf(a.id) - frameChain(nodes.get(id)!.box, frames).indexOf(b.id) : a.w * a.h - b.w * b.h)[0]; if (lane) { const all = held.get(lane); if (all) all.push(idOf(id)); else held.set(lane, [idOf(id)]); } }
      if (held.size) own.push(`<laneSet id="${fresh("lanes")}">${[...held].map(([frame, inIt]) => { const id = fresh("lane"); if (!laneDrawn.has(frame)) { laneDrawn.add(frame); shape(id, frame, ` isHorizontal="${across(frame)}"`); } return `<lane id="${id}" name="${xmlEscape(frame.text)}">${inIt.map((node) => `<flowNodeRef>${node}</flowNodeRef>`).join("")}</lane>`; }).join("")}</laneSet>`);
      for (const id of part) {
        const { box, kind, element, name, sign, repeats, interrupting, time, on, step } = nodes.get(id)!, to = idOf(id);
        const inner = (repeats ? "<standardLoopCharacteristics/>" : "") + (sign ? `<${sign}EventDefinition>${sign === "timer" && time ? `<timeDuration>${xmlEscape(time)}</timeDuration>` : ""}</${sign}EventDefinition>` : "");
        own.push(`<${element} id="${to}"${name ? ` name="${xmlEscape(name)}"` : ""}${on !== undefined ? ` attachedToRef="${idOf(on)}"` : ""}${kind === "boundary" && interrupting === false ? ` cancelActivity="false"` : ""}${step ? ` minera:drawnAs="step"` : box.shape === "hexagon" && !box.bpmn ? ` minera:drawnAs="state"` : ""}>${inner}</${element}>`);
        shape(to, box);
      }
      for (const flow of flows) if (mine.has(flow.from)) { const id = fresh("f"); own.push(`<sequenceFlow id="${id}"${flow.name ? ` name="${xmlEscape(flow.name)}"` : ""} sourceRef="${idOf(flow.from)}" targetRef="${idOf(flow.to)}"/>`); if (!flow.unseen) edge(id, betweenShapes(flow.points, nodes.get(flow.from)!, nodes.get(flow.to)!), flow.name, flow.label); }
      if (!index) {
        for (const box of things) { const id = idOf(box.id); own.push(box.shape === "store" ? `<dataStoreReference id="${id}" name="${xmlEscape(box.text)}"/>` : `<dataObjectReference id="${id}" name="${xmlEscape(box.text)}"/>`); shape(id, box); }
        for (const box of [...notes, ...parts.filter((other) => !whole.includes(other)).flatMap((other) => other.map((id) => nodes.get(id)!.box).filter(({ text }) => text))]) { const id = idOf(box.id); own.push(`<textAnnotation id="${id}"><text>${xmlEscape(box.text)}</text></textAnnotation>`); shape(id, box); }
        for (const link of links) if (!link.message) { const id = fresh("a"); own.push(`<association id="${id}" sourceRef="${idOf(link.from)}" targetRef="${idOf(link.to)}"/>`); edge(id, link.points, ""); }
          else { const id = fresh("m"); pools.push(`<messageFlow id="${id}"${link.name ? ` name="${xmlEscape(link.name)}"` : ""} sourceRef="${idOf(link.from)}" targetRef="${idOf(link.to)}"/>`); edge(id, link.points, link.name); }
      }
      const called = pooled.get(index)?.text || (whole.length > 1 ? `${title ? `${title}, ` : ""}from “${first}”` : title);
      processes.push(`<process id="${process}"${called ? ` name="${xmlEscape(called)}"` : ""} isExecutable="false">${own.join("")}</process>`);
    });
    if (shapes.length) planes.push(`<bpmndi:BPMNDiagram id="${fresh("d")}"><bpmndi:BPMNPlane id="${fresh("d")}">${shapes.join("")}${edges.join("")}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`);
  });
  if (!processes.length) return null;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:minera="https://minera.local/drawing" targetNamespace="https://minera.local/drawing">${pools.length ? `<collaboration id="collaboration">${pools.join("")}</collaboration>` : ""}${processes.join("")}${planes.join("")}</definitions>\n`;
}
/** Of what has no place: the frames a box stands in, the innermost first. */
function frameChain(box: SketchBox, frames: readonly SketchBox[]): string[] {
  const chain: string[] = [];
  for (let at = box.within; at !== undefined && !chain.includes(at); at = frames.find(({ id }) => id === at)?.within) chain.push(at);
  return chain;
}
