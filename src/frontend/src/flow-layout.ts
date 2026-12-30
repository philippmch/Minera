// Round QI: a discovered model drawn as a flow from top to bottom, in the shapes of BPMN: steps in boxes, a diamond where the ways part
// and one where they meet, a way around what may be left out, a dashed way back to what is done again. Every block is laid out
// around the line that leads into it from above and out of it below, so blocks stack and stand side by side as they are.
import type { FlowBlock } from "./flow-blocks";
import { NAME_LINE_H, nameLines, type ViewBox } from "./layout";
import { oneLine } from "./display-label";
import { numberFormat, type ActivityStat } from "./types";

export interface FlowStep { x: number; y: number; w: number; h: number; name: string; lines: readonly string[]; figure: string; title: string; }
export interface FlowGate { x: number; y: number; glyph: string; title: string; }
export interface FlowLine { path: string; back: boolean; arrow: boolean; }
export interface FlowLabel { x: number; y: number; text: string; title: string; before: boolean; }
/** Where cases begin, and where they end. */
export interface FlowEnd { x: number; y: number; kind: "start" | "end"; title: string; }
export interface FlowLayout { steps: FlowStep[]; gates: FlowGate[]; lines: FlowLine[]; labels: FlowLabel[]; ends: FlowEnd[]; fit: ViewBox; }

/** The corner of a diamond from its middle, the radius of a start or an end, the least space between two boxes and beside a way, above and below what stands on a way back, and what a word beside a way takes. */
export const GATE = 11, END = 11;
const GAP = 26, LEAD = 24, SIDE = 22, LANE = 20, BOX_H = 42, BACK = 30, LETTER = 6.1, ROUND = 9, PAD = 34;

interface Way { points: [number, number][]; back: boolean; arrow: boolean; }
/** A block drawn: how far it reaches to the left and right of its line, how tall it is, and what it is made of. */
interface Drawn { left: number; right: number; h: number; steps: FlowStep[]; gates: FlowGate[]; ways: Way[]; labels: FlowLabel[]; ends: FlowEnd[]; }

// Made with the first text: a helper thread that never draws has no document (round LM-C313).
let measure: CanvasRenderingContext2D | null | undefined;
const widthOf = (text: string): number => { if (measure === undefined) measure = document.createElement("canvas").getContext("2d"); if (!measure) return text.length * 7; measure.font = '600 12.5px "Familjen Grotesk", sans-serif'; return measure.measureText(text).width; };

const empty = (h: number): Drawn => ({ left: 0, right: 0, h, steps: [], gates: [], ways: [], labels: [], ends: [] });
/** Puts a drawn block into another, moved; `up` turns it so that its ways lead from below to above. */
function put(into: Drawn, own: Drawn, dx: number, dy: number, up = false): void {
  const y = (value: number) => dy + (up ? own.h - value : value);
  for (const step of own.steps) into.steps.push({ ...step, x: step.x + dx, y: y(step.y) });
  for (const gate of own.gates) into.gates.push({ ...gate, x: gate.x + dx, y: y(gate.y) });
  for (const label of own.labels) into.labels.push({ ...label, x: label.x + dx, y: y(label.y) });
  for (const end of own.ends) into.ends.push({ ...end, x: end.x + dx, y: y(end.y) });
  for (const way of own.ways) into.ways.push({ ...way, points: way.points.map(([x, at]) => [x + dx, y(at)]) });
  into.left = Math.max(into.left, own.left - dx); into.right = Math.max(into.right, own.right + dx);
}

/** "3%", "under 1%", "over 99%": a share that is not all and not nothing is not told as such. */
export function shareWords(part: number, of: number): string {
  const share = 100 * part / of;
  return part && share < 1 ? "under 1%" : part < of && share > 99 ? "over 99%" : `${Math.round(share)}%`;
}

export const GATE_WORDS: Record<string, string> = {
  "": "One of these ways", "+": "All of these, in any order", "○": "One or more of these", "↔": "All of these, one after the other in any order",
};
const GLYPHS = { one: "", loop: "", all: "+", some: "○", turns: "↔", step: "", seq: "" } as const;

/** The flow as a drawing. `counted`: whether the tallies of its blocks hold what the cases do. */
export function flowLayout(flow: FlowBlock, activities: readonly ActivityStat[], counted: boolean): FlowLayout {
  const cases = (count: number) => `${numberFormat.format(count)} ${count === 1 ? "case" : "cases"}`, times = (count: number) => count === 1 ? "once" : `${numberFormat.format(count)} times`;

  const step = (own: FlowBlock, again = ""): Drawn => {
    const stat = activities[own.activity], done = counted ? own.tally.came - own.tally.skipped : stat?.count, name = oneLine(stat?.name ?? "?"), lines = nameLines(name, widthOf), figure = `${done === undefined ? "" : numberFormat.format(done)}${again && ` · ${again}`}`;
    const w = Math.max(84, Math.ceil(Math.max(...lines.map(widthOf), figure.length * LETTER)) + 26), h = BOX_H + (lines.length - 1) * NAME_LINE_H;
    return { ...empty(h), left: w / 2, right: w / 2, steps: [{ x: 0, y: h / 2, w, h, name, lines, figure, title: `${name}${done === undefined ? "" : `, done ${times(done)}`}` }] };
  };

  const stacked = (drawn: readonly Drawn[]): Drawn => {
    const all = empty(0);
    let y = 0;
    drawn.forEach((own, place) => {
      if (place) { all.ways.push({ points: [[0, y], [0, y + GAP]], back: false, arrow: own.steps.some(({ x, y: top, h }) => !x && top === h / 2) }); y += GAP; }
      put(all, own, 0, y); y += own.h;
    });
    return { ...all, h: y };
  };

  /** Ways side by side between two diamonds, with one around them where they may be left out, or one back for doing them again. */
  const gated = (own: FlowBlock, lanes: readonly Drawn[], { glyph = "", skip = false, back = null, shares = [], axis }: { glyph?: string; skip?: boolean; back?: Drawn | null; shares?: readonly string[]; axis?: number }): Drawn => {
    const all = empty(0), { came, skipped, again } = own.tally, tallied = counted && came > 0, top = 2 * GATE, tallest = Math.max(...lanes.map(({ h }) => h));
    // Round RE: what is done before a repeat has room on the way back, however short what is repeated is: "12% again" stood across "Documents requested again".
    const lead = Math.max(shares.length ? LEAD + 6 : LEAD, back?.steps.length ? (back.h + 2 * BACK - top - tallest) / 2 : 0), bottom = top + 2 * lead + tallest;
    // The lanes stand around the line in the middle; one alone stands on it, and so does the one given as `axis`.
    const at: number[] = [];
    let x = 0;
    lanes.forEach((lane, place) => { if (place) x += SIDE + lane.left; at.push(x); x += lane.right; });
    const shift = axis === undefined ? (at[0] + at[lanes.length - 1]) / 2 : at[axis];
    lanes.forEach((lane, place) => {
      const lx = at[place] - shift, from = top + lead, turn = Math.sign(lx) * GATE;
      put(all, lane, lx, from);
      all.ways.push({ points: lx ? [[turn, GATE], [lx, GATE], [lx, from]] : [[0, top], [0, from]], back: false, arrow: true });
      all.ways.push({ points: lx ? [[lx, from + lane.h], [lx, bottom + GATE], [turn, bottom + GATE]] : [[0, from + lane.h], [0, bottom]], back: false, arrow: false });
      if (shares[place]) all.labels.push({ x: lx + 6, y: from - 11, text: shares[place], title: "", before: false });
    });
    all.gates.push({ x: 0, y: GATE, glyph, title: skip && lanes.length === 1 ? "May be left out" : back ? "Where cases come back to" : GATE_WORDS[glyph] }, { x: 0, y: bottom + GATE, glyph, title: back ? "May be done again" : glyph ? "Goes on once these are done" : "The ways meet" });
    if (skip) {
      const lx = all.right + LANE, text = tallied ? `${shareWords(skipped, came)} skip` : "may skip";
      all.ways.push({ points: [[GATE, GATE], [lx, GATE], [lx, bottom + GATE], [GATE, bottom + GATE]], back: false, arrow: false });
      all.labels.push({ x: lx + 5, y: top + lead + tallest / 2, text, title: tallied ? `Left out by ${numberFormat.format(skipped)} of ${cases(came)}` : "May be left out", before: false });
      all.right = lx + 8 + text.length * LETTER;
    }
    if (back) {
      const text = tallied && came > skipped ? `${shareWords(again, came - skipped)} again` : "may repeat", title = tallied ? `Done more than once by ${numberFormat.format(again)} of ${cases(came - skipped)}` : "May be done again";
      const inner = back.steps.length ? back.left + back.right : 0, lx = -(all.left + LANE + (inner ? back.right : 0)), foot = bottom + GATE, from = (GATE + foot - back.h) / 2;
      if (inner) put(all, back, lx, from, true);
      all.ways.push(...(inner ? [{ points: [[-GATE, foot], [lx, foot], [lx, from + back.h]] as [number, number][], back: true, arrow: true }, { points: [[lx, from], [lx, GATE], [-GATE, GATE]] as [number, number][], back: true, arrow: true }] : [{ points: [[-GATE, foot], [lx, foot], [lx, GATE], [-GATE, GATE]] as [number, number][], back: true, arrow: true }]));
      const beside = inner ? foot - 8 : top + lead + tallest / 2;
      all.labels.push({ x: lx - 5, y: beside, text, title, before: true });
      all.left = Math.max(all.left, -lx + 8 + text.length * LETTER);
    }
    all.h = bottom + 2 * GATE;
    return all;
  };

  /** `last`: nothing follows it, so that what may be left out is where cases may end. */
  const draw = (own: FlowBlock, last = false): Drawn => {
    if (own.skip && last && (own.kind === "seq" || own.kind === "step")) {
      const rest = draw({ ...own, skip: false }, true), { came, skipped } = own.tally, tallied = counted && came > 0, text = tallied ? `${shareWords(skipped, came)} end here` : "may end here";
      const all = empty(2 * GATE + GAP + rest.h), x = GATE + 34;
      put(all, rest, 0, 2 * GATE + GAP);
      all.gates.unshift({ x: 0, y: GATE, glyph: "", title: "Goes on, or ends here" });
      all.ways.push({ points: [[0, 2 * GATE], [0, 2 * GATE + GAP]], back: false, arrow: true }, { points: [[GATE, GATE], [x, GATE]], back: false, arrow: true });
      all.ends.push({ x: x + END, y: GATE, kind: "end", title: tallied ? `${numberFormat.format(skipped)} of ${cases(came)} end here` : "Cases may end here" });
      all.labels.push({ x: x + 2 * END + 5, y: GATE, text, title: "", before: false });
      return { ...all, right: Math.max(all.right, x + 2 * END + 8 + text.length * LETTER) };
    }
    if (own.kind === "loop") {
      const [body] = own.parts, { came, skipped, again } = own.tally, done = came - skipped, alone = !own.back;
      // A step done again says so in its box, as a loop marker does in BPMN.
      const inner = alone && body.kind === "step" && !body.skip ? step(body, counted && done > 0 ? `${shareWords(again, done)} again ↻` : "may repeat ↻") : null;
      if (inner) { inner.steps[0].title += counted ? `, by ${numberFormat.format(again)} of ${cases(done)} more than once` : ", may be done again"; return own.skip ? gated(own, [inner], { skip: true }) : inner; }
      if (alone) return gated(own, [draw(body)], { skip: own.skip, back: empty(0) });
      const round = gated(own, [draw(body)], { back: draw(own.back!) });
      return own.skip ? gated(own, [round], { skip: true }) : round;
    }
    if (own.kind === "step") return own.skip ? gated(own, [step(own)], { skip: true }) : step(own);
    if (own.kind === "seq") {
      const inner = stacked(own.parts.map((part, place) => draw(part, last && place === own.parts.length - 1)));
      return own.skip ? gated(own, [inner], { skip: true }) : inner;
    }
    // Of ways side by side the ones taken most stand in the middle.
    const parts = own.kind === "one" && counted ? middled(own.parts) : own.parts, done = own.tally.came - own.tally.skipped;
    const shares = own.kind === "one" && counted && done > 0 ? parts.map(({ tally }) => shareWords(tally.came, own.tally.came)) : [], lanes = parts.map((part) => draw(part));
    if (own.kind === "one") return gated(own, lanes, { skip: own.skip, shares, ...(shares.length ? { axis: Math.floor((parts.length - 1) / 2) } : {}) });
    const inner = gated(own, lanes, { glyph: GLYPHS[own.kind] });
    return own.skip ? gated(own, [inner], { skip: true }) : inner;
  };

  const inner = draw(flow, true), all = empty(0), from = 2 * END + GAP;
  put(all, inner, 0, from);
  all.ends.push({ x: 0, y: END, kind: "start", title: "Cases start here" }, { x: 0, y: from + inner.h + GAP + END, kind: "end", title: "Cases end here" });
  all.ways.push({ points: [[0, 2 * END], [0, from]], back: false, arrow: true }, { points: [[0, from + inner.h], [0, from + inner.h + GAP]], back: false, arrow: true });
  const h = from + inner.h + GAP + 2 * END, half = Math.max(all.left, all.right, 60);
  // A flow much wider to one side is not held in the middle: half of its panel would stay empty.
  const lop = Math.min(all.left, all.right) < 0.5 * half, left = lop ? all.left : half, right = lop ? all.right : half;
  return { steps: all.steps, gates: all.gates, labels: all.labels, ends: all.ends, lines: all.ways.map(({ points, back, arrow }) => ({ path: rounded(points), back, arrow })), fit: { x: -left - PAD, y: -PAD / 2, w: left + right + 2 * PAD, h: h + PAD } };
}

/** The most taken first in the middle, then in turn to its right and left. */
function middled(parts: readonly FlowBlock[]): FlowBlock[] {
  const out: FlowBlock[] = [];
  [...parts].sort((a, b) => b.tally.came - a.tally.came).forEach((part, place) => place % 2 ? out.push(part) : out.unshift(part));
  return out;
}

/** A way along these points, its corners rounded. */
function rounded(points: readonly (readonly [number, number])[]): string {
  let path = `M ${points[0][0]} ${points[0][1]}`;
  for (let at = 1; at < points.length; at++) {
    const [x, y] = points[at], next = points[at + 1];
    if (!next) { path += ` L ${x} ${y}`; break; }
    const [px, py] = points[at - 1], [nx, ny] = next, before = Math.hypot(x - px, y - py), after = Math.hypot(nx - x, ny - y), r = Math.min(ROUND, before / 2, after / 2);
    if (!r) continue;
    path += ` L ${x + (px - x) * r / before} ${y + (py - y) * r / before} Q ${x} ${y} ${x + (nx - x) * r / after} ${y + (ny - y) * r / after}`;
  }
  return path;
}
