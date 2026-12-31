// Round RI: a BPMN file drawn again as its author drew it, with the figures of a log on its steps.
import { isStep, planeOf, type BpmnFile, type BpmnNode, type Box } from "./bpmn-file";
import { laidOut } from "./bpmn-layout";
import { nameLines, type ViewBox } from "./layout";
import { xmlEscape } from "./sheet-export";

/** What is said of a step: a figure below it, one above it for what goes wrong there, and all of it in words. */
export interface StepFigure { figure: string | null; wrong: string | null; title: string; /** 0 to 1: how much its box is tinted. */ tint: number; /** The log does not have it. */ absent: boolean; /** Round RJ: above it, how long it is waited for. */ wait?: string | null; }
export interface Palette { ink: string; soft: string; line: string; paper: string; box: string; accent: string; accentDeep: string; }
export const PAGE_PALETTE: Palette = { ink: "var(--ink)", soft: "var(--ink-70)", line: "var(--ink-45)", paper: "var(--paper)", box: "var(--paper-raised)", accent: "var(--copper)", accentDeep: "var(--copper-deep)" };
export const PRINT_PALETTE: Palette = { ink: "#201d18", soft: "#6b655b", line: "#8c867b", paper: "#ffffff", box: "#fbf9f4", accent: "#b04a1e", accentDeep: "#8f3f17" };

export interface BpmnDrawing {
  fit: ViewBox;
  /** Drawn once: figures and colours come later (`bpmnSvg`). */
  parts: readonly Part[];
  /** Where each step and event stands, by its middle. */
  steps: { id: string; name: string; x: number; y: number; w: number; h: number; }[];
  /** How large the drawing's boxes are beside the usual 100 by 80. */
  unit: number;
  /** Round RM: its author gave no places: the steps were put in order here. */
  laid?: true;
}
type Part =
  | { of: "frame"; box: Box; name: string; across: boolean; head: number; dashed: boolean; round: number }
  | { of: "line"; path: string; kind: "flow" | "message" | "note"; end: boolean; /** Round RJ: a flow's id, and where a figure of it stands. */ id?: string; figure?: { x: number; y: number; anchor: "start" | "middle" } }
  | { of: "node"; node: BpmnNode; box: Box; /** Round RJ: above its name, where that stands above it. */ over?: number }
  | { of: "text"; x: number; y: number; lines: readonly string[]; anchor: "start" | "middle" }
  | { of: "note"; box: Box; lines: readonly string[] }
  | { of: "thing"; box: Box; store: boolean };

const FONT = 11.5, LINE = 13;
const wide = (text: string) => text.length * 6.1;
const at = (value: number) => String(Math.round(value * 10) / 10);
const middle = ({ x, y, w, h }: Box) => ({ x: x + w / 2, y: y + h / 2 });
const wrapped = (name: string, width: number, unit: number) => name ? nameLines(name, (text) => wide(text) * unit, Math.max(width, 40 * unit)) : [];

/** Round RM: a diamond or an oval of a flowchart, wide enough for its words, which BPMN writes beside it. */
const holdsName = ({ kind, name }: BpmnNode, { w, h }: Box, unit: number): boolean => name !== "" && kind !== "boundary" && (GATES[kind] ? w >= 76 * unit && h >= 40 * unit : w > 1.4 * h || h >= 54 * unit);
const GATES: Record<string, string> = { exclusive: "×", parallel: "+", inclusive: "○", events: "⬠", complex: "✱" };

/** Lays out the page that shows `process`, or draws one where the file has none (bpmn-layout.ts). */
export function bpmnDrawing(file: BpmnFile, process: string): BpmnDrawing | null {
  const own = planeOf(file, process), plane = own ?? laidOut(file, process);
  if (!plane.shapes.size) return null;
  const { shapes, lines } = plane, byId = new Map(file.nodes.map((node) => [node.id, node])), drawn = (id: string) => { const shape = shapes.get(id); return shape && shape.w > 0 && shape.h > 0 ? shape : null; };
  const holds = new Set(file.nodes.filter(({ id, within }) => within !== null && drawn(id)).map(({ within }) => within!));
  // A call drawn with the process it calls in it is a frame around that, not a step over it.
  const around = (box: Box) => file.nodes.some(({ id }) => { const other = drawn(id); return !!other && other !== box && other.w * other.h < box.w * box.h / 2 && other.x > box.x && other.y > box.y && other.x + other.w < box.x + box.w && other.y + other.h < box.y + box.h; });
  const opened = ({ id, element }: BpmnNode) => shapes.get(id)?.expanded !== false && (holds.has(id) || element === "callActivity" && !!drawn(id) && around(drawn(id)!));
  // What stands in a subprocess that is folded on this page is not on it.
  const hidden = (id: string | null): boolean => { const own = id === null ? undefined : byId.get(id); return !!own && (!!drawn(own.id) && !opened(own) || hidden(own.within)); };
  const nodes = file.nodes.filter((node) => drawn(node.id) && !hidden(node.within));
  const tasks = nodes.filter((node) => node.kind === "task").map(({ id }) => { const { w, h } = drawn(id)!; return Math.min(w / 100, h / 60); }).sort((a, b) => a - b);
  const usual = tasks.length ? tasks[tasks.length >> 1] : 1, unit = Math.min(4, Math.max(0.35, usual > 1.6 ? usual : Math.min(1, usual)));
  const parts: Part[] = [], texts: Part[] = [], line = LINE * unit;
  const text = (name: string, x: number, y: number, width: number, anchor: "start" | "middle" = "middle") => { const own = wrapped(name, width, unit); if (own.length) texts.push({ of: "text", x, y, lines: own, anchor }); };
  for (const { id, name } of file.pools) { const box = drawn(id); if (box) parts.push({ of: "frame", box, name, across: box.across, head: 30 * unit, dashed: false, round: 0 }); }
  for (const { id, name } of file.lanes) { const box = drawn(id); if (box) parts.push({ of: "frame", box, name, across: box.across, head: 30 * unit, dashed: false, round: 0 }); }
  for (const { id, kind, name } of file.things) { const box = drawn(id); if (box && kind === "group") parts.push({ of: "frame", box, name: "", across: true, head: 0, dashed: true, round: 8 * unit }); if (box && kind === "group") text(name, box.x + box.w / 2, box.y + line, box.w); }
  for (const node of nodes) if (opened(node)) { const box = drawn(node.id)!; parts.push({ of: "frame", box, name: "", across: true, head: 0, dashed: node.byEvent, round: 10 * unit }); text(node.name, box.x + box.w / 2, box.y + line * 1.2, box.w - 10); }
  const shownFlow = (id: string) => lines.get(id);
  /** Round RJ: behind its name, or beside the first piece of the line that has room for it. */
  const besideLine = ({ points, label }: { points: readonly { x: number; y: number }[]; label: Box | null }, name: string): { x: number; y: number; anchor: "start" | "middle" } => {
    if (name && label) { const own = wrapped(name, Math.max(label.w + 8, 60 * unit), unit), x = label.x + label.w / 2; return { x: x + (wide(own[own.length - 1]) / 2 + 3) * unit, y: label.y + line * (own.length - 0.2), anchor: "start" }; }
    const long = (at: number) => at + 1 < points.length ? Math.hypot(points[at + 1].x - points[at].x, points[at + 1].y - points[at].y) : 0, from = !name && long(1) > long(0) ? 1 : 0, a = points[from], b = points[from + 1];
    // Beside its name, which stands above a line that goes across and right of one that goes down.
    return Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + (name ? line : -5 * unit), anchor: "middle" } : { x: a.x + 5 * unit, y: (a.y + b.y) / 2 + (name ? line : 0), anchor: "start" };
  };
  const draw = (id: string, name: string, kind: "flow" | "message" | "note") => {
    const own = shownFlow(id);
    if (!own || own.points.length < 2) return;
    parts.push({ of: "line", kind, end: kind !== "note", ...(kind === "flow" ? { id, figure: besideLine(own, name) } : {}), path: own.points.map((point, index) => `${index ? "L" : "M"} ${at(point.x)} ${at(point.y)}`).join(" ") });
    if (!name) return;
    if (own.label) text(name, own.label.x + own.label.w / 2, own.label.y + line * 0.8, Math.max(own.label.w + 8, 60 * unit));
    else { const a = own.points[0], b = own.points[1]; text(name, Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? (a.x + b.x) / 2 : a.x + (wide(name) / 2 + 5) * unit, (a.y + b.y) / 2 - (Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 5 * unit : 0), 90 * unit); }
  };
  for (const { id, name, within } of file.flows) if (!hidden(within)) draw(id, name, "flow");
  for (const { id, name, kind } of file.links) draw(id, name, kind);
  for (const { id, kind, name } of file.things) { const box = drawn(id); if (!box || kind === "group") continue; parts.push({ of: "thing", box, store: kind === "store" }); const own = box.label; text(name, own ? own.x + own.w / 2 : box.x + box.w / 2, own ? own.y + line * 0.8 : box.y + box.h + line, own ? own.w + 8 : 90 * unit); }
  for (const { id, text: words } of file.notes) { const box = drawn(id); if (box) parts.push({ of: "note", box, lines: wrapped(words, box.w - 8 * unit, unit) }); }
  for (const node of nodes) {
    if (opened(node)) continue;
    const box = drawn(node.id)!;
    const part: Part & { of: "node" } = { of: "node", node, box };
    parts.push(part);
    if (node.kind === "task" || node.kind === "subprocess" || !node.name || holdsName(node, box, unit)) continue;
    const own = box.label, below = !/^(?:exclusive|parallel|inclusive|events|complex)$/.test(node.kind), width = Math.max(own?.w ?? 0, 92 * unit), count = wrapped(node.name, width, unit).length;
    const high = own ? own.y : box.y - line * count - 2 * unit;
    if (!below && high < box.y && high + line * count > box.y - 12 * unit && Math.abs((own ? own.x + own.w / 2 : box.x + box.w / 2) - box.x - box.w / 2) < width) part.over = high - 7 * unit;
    text(node.name, own ? own.x + own.w / 2 : box.x + box.w / 2, own ? own.y + line * 0.8 : below ? box.y + box.h + line * 1.1 : box.y - line * (count - 1) - 5 * unit, width);
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const reach = (x: number, y: number) => { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); };
  for (const part of [...parts, ...texts]) {
    if (part.of === "line") for (const [, x, y] of part.path.matchAll(/([-\d.]+) ([-\d.]+)/g)) reach(Number(x), Number(y));
    else if (part.of === "text") { const half = Math.max(...part.lines.map(wide)) * unit / 2; reach(part.x - half, part.y - line); reach(part.x + half, part.y + line * (part.lines.length - 1) + 4 * unit); }
    else { reach(part.box.x, part.box.y - (part.of === "node" ? 26 * unit : 0)); reach(part.box.x + part.box.w, part.box.y + part.box.h + (part.of === "node" ? 9 * unit : 0)); }
  }
  if (!(right > left)) return null;
  const edge = 14 * unit;
  return { unit, ...(own ? {} : { laid: true as const }), parts: [...parts, ...texts], fit: { x: left - edge, y: top - edge, w: right - left + 2 * edge, h: bottom - top + 2 * edge },
    steps: nodes.filter((node) => node.process === process && isStep(node, file)).map(({ id, name }) => { const box = drawn(id)!; return { id, name, ...middle(box), w: box.w, h: box.h }; }) };
}

const SIGNS: Record<string, string> = { conditional: "≡", signal: "△", escalation: "↑", compensate: "«", cancel: "×", error: "↯", multiple: "⬠", link: "➔" };
/** The drawing as SVG, its colours from the palette and what is known of each step on it. */
export function bpmnSvg({ parts, unit }: BpmnDrawing, figures: ReadonlyMap<string, StepFigure> | null, colors: Palette, prefix: string, /** Round RJ: what is said at an arrow, by its id. */ onLines?: ReadonlyMap<string, string>): string {
  const { ink, soft, line, paper, box: plain, accent, accentDeep } = colors, size = FONT * unit, step = LINE * unit, stroke = (width: number) => `stroke-width="${at(width * unit)}"`;
  const words = (x: number, y: number, lines: readonly string[], more = "") => lines.map((own, index) => `<text x="${at(x)}" y="${at(y + index * step)}" font-size="${at(size)}"${more ? ` ${more}` : ""}>${xmlEscape(own)}</text>`).join("");
  const pill = (x: number, y: number, figure: string, fill: string, color: string, edge: string) => { const half = (figure.length * 6.3 + 12) * unit / 2, high = 15 * unit; return `<rect x="${at(x - half)}" y="${at(y - high / 2)}" width="${at(2 * half)}" height="${at(high)}" rx="${at(high / 2)}" fill="${fill}" stroke="${edge}" ${stroke(0.8)}/><text x="${at(x)}" y="${at(y + 3.6 * unit)}" text-anchor="middle" font-size="${at(10.5 * unit)}" font-weight="600" fill="${color}">${xmlEscape(figure)}</text>`; };
  const out = [`<defs><marker id="${prefix}flow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${at(8 * unit)}" markerHeight="${at(8 * unit)}" markerUnits="userSpaceOnUse" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="${ink}"/></marker><marker id="${prefix}message" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${at(9 * unit)}" markerHeight="${at(9 * unit)}" markerUnits="userSpaceOnUse" orient="auto"><path d="M 1 1 L 9 5 L 1 9 z" fill="${plain}" stroke="${line}"/></marker></defs>`];
  const pills: string[] = [];
  for (const part of parts) {
    if (part.of === "frame") {
      const { x, y, w, h } = part.box;
      out.push(`<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" rx="${at(part.round)}" fill="none" stroke="${line}" ${stroke(1)}${part.dashed ? ` stroke-dasharray="${at(5 * unit)} ${at(4 * unit)}"` : ""}/>`);
      if (part.name && part.head) {
        const along = part.across ? h : w, lines = wrapped(part.name, along - 12 * unit, unit).slice(0, 2), cx = part.across ? x + part.head / 2 : x + w / 2, cy = part.across ? y + h / 2 : y + part.head / 2;
        out.push(`<g${part.across ? ` transform="rotate(-90 ${at(cx)} ${at(cy)})"` : ""}>${words(cx, cy + 4 * unit - step * (lines.length - 1) / 2, lines, `text-anchor="middle" fill="${soft}"`)}</g>`);
      }
    } else if (part.of === "line") { const said = part.id === undefined ? undefined : onLines?.get(part.id); if (said && part.figure) pills.push(words(part.figure.x, part.figure.y, [said], `text-anchor="${part.figure.anchor}" font-weight="600" fill="${ink}" stroke="${paper}" stroke-width="${at(3 * unit)}" paint-order="stroke" stroke-linejoin="round"`)); out.push(`<path d="${part.path}" fill="none" stroke="${part.kind === "flow" ? ink : line}" ${stroke(part.kind === "flow" ? 1.2 : 1)}${part.kind === "flow" ? "" : ` stroke-dasharray="${part.kind === "message" ? `${at(7 * unit)} ${at(5 * unit)}` : `${at(1.5 * unit)} ${at(4 * unit)}`}"`} stroke-linejoin="round"${part.end ? ` marker-end="url(#${prefix}${part.kind})"` : ""}/>`); }
    else if (part.of === "text") out.push(words(part.x, part.y, part.lines, `text-anchor="${part.anchor}" fill="${soft}" stroke="${paper}" stroke-width="${at(3 * unit)}" paint-order="stroke" stroke-linejoin="round"`));
    else if (part.of === "note") { const { x, y, h } = part.box, hook = 8 * unit; out.push(`<path d="M ${at(x + hook)} ${at(y)} H ${at(x)} V ${at(y + h)} H ${at(x + hook)}" fill="none" stroke="${line}" ${stroke(1)}/>${words(x + 6 * unit, y + step, part.lines, `fill="${soft}"`)}`); }
    else if (part.of === "thing") {
      const { x, y, w, h } = part.box, fold = Math.min(w, h) * 0.3;
      out.push(part.store ? `<path d="M ${at(x)} ${at(y + h * 0.15)} V ${at(y + h * 0.85)} A ${at(w / 2)} ${at(h * 0.15)} 0 0 0 ${at(x + w)} ${at(y + h * 0.85)} V ${at(y + h * 0.15)} A ${at(w / 2)} ${at(h * 0.15)} 0 0 0 ${at(x)} ${at(y + h * 0.15)} A ${at(w / 2)} ${at(h * 0.15)} 0 0 0 ${at(x + w)} ${at(y + h * 0.15)}" fill="${plain}" stroke="${line}" ${stroke(1)}/>`
        : `<path d="M ${at(x)} ${at(y)} H ${at(x + w - fold)} L ${at(x + w)} ${at(y + fold)} V ${at(y + h)} H ${at(x)} Z M ${at(x + w - fold)} ${at(y)} V ${at(y + fold)} H ${at(x + w)}" fill="${plain}" stroke="${line}" ${stroke(1)}/>`);
    } else {
      const { node, box: { x, y, w, h } } = part, told = figures?.get(node.id), cx = x + w / 2, cy = y + h / 2, faint = told?.absent ? ` opacity="0.55"` : "", dash = told?.absent ? ` stroke-dasharray="${at(4 * unit)} ${at(3 * unit)}"` : "";
      out.push(`<g${told ? ` data-step="${xmlEscape(node.id)}"` : ""}><title>${xmlEscape(told?.title ?? node.name)}</title><g${faint}>`);
      if (node.kind === "task" || node.kind === "subprocess") {
        out.push(`<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" rx="${at(8 * unit)}" fill="${plain}" stroke="${ink}" ${stroke(node.element === "callActivity" ? 3 : 1.3)}${dash}/>`);
        if (told && told.tint > 0) out.push(`<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" rx="${at(8 * unit)}" fill="${accent}" fill-opacity="${(0.08 + told.tint * 0.4).toFixed(2)}"/>`);
        const lines = wrapped(node.name, w - 8 * unit, unit), marks = [node.repeats ? "↻" : "", node.kind === "subprocess" ? "⊞" : ""].filter(Boolean).join(" ");
        out.push(words(cx, cy + 4 * unit - step * (lines.length - 1) / 2 - (marks ? 4 * unit : 0), lines, `text-anchor="middle" fill="${ink}"`));
        if (marks) out.push(`<text x="${at(cx)}" y="${at(y + h - (told?.figure ? 12 : 5) * unit)}" text-anchor="middle" font-size="${at(12 * unit)}" fill="${soft}">${marks}</text>`);
      } else if (holdsName(node, part.box, unit)) {
        const gate = !!GATES[node.kind], lines = wrapped(node.name, w * (gate ? 0.72 : 0.86), unit), shape = (look: string) => gate ? `<path d="M ${at(cx)} ${at(y)} L ${at(x + w)} ${at(cy)} L ${at(cx)} ${at(y + h)} L ${at(x)} ${at(cy)} Z" ${look}/>` : w > 1.4 * h ? `<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" rx="${at(h / 2)}" ${look}/>` : `<ellipse cx="${at(cx)}" cy="${at(cy)}" rx="${at(w / 2)}" ry="${at(h / 2)}" ${look}/>`;
        out.push(shape(`fill="${plain}" stroke="${ink}" ${stroke(node.kind === "end" ? 2.4 : 1.3)}${dash}`));
        if (told && told.tint > 0) out.push(shape(`fill="${accent}" fill-opacity="${(0.08 + told.tint * 0.4).toFixed(2)}"`));
        out.push(words(cx, cy + 4 * unit - step * (lines.length - 1) / 2, lines, `text-anchor="middle" fill="${ink}"`));
      } else if (GATES[node.kind]) out.push(`<path d="M ${at(cx)} ${at(y)} L ${at(x + w)} ${at(cy)} L ${at(cx)} ${at(y + h)} L ${at(x)} ${at(cy)} Z" fill="${plain}" stroke="${ink}" ${stroke(1.3)}/><text x="${at(cx)}" y="${at(cy)}" dy="0.36em" text-anchor="middle" font-size="${at(Math.min(w, h) * 0.52)}" fill="${ink}">${GATES[node.kind]}</text>`);
      else {
        const r = Math.min(w, h) / 2, twice = node.kind === "event" || node.kind === "boundary";
        out.push(`<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(r)}" fill="${plain}" stroke="${ink}" ${stroke(node.kind === "end" ? 3 : 1.3)}${dash || (!node.interrupting && node.kind === "boundary" ? ` stroke-dasharray="${at(4 * unit)} ${at(3 * unit)}"` : "")}/>`);
        if (told && told.tint > 0) out.push(`<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(r)}" fill="${accent}" fill-opacity="${(0.08 + told.tint * 0.4).toFixed(2)}"/>`);
        if (twice) out.push(`<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(r * 0.8)}" fill="none" stroke="${ink}" ${stroke(1)}/>`);
        const own = r * 0.5;
        if (node.sign === "message") out.push(`<path d="M ${at(cx - own)} ${at(cy - own * 0.7)} H ${at(cx + own)} V ${at(cy + own * 0.7)} H ${at(cx - own)} Z M ${at(cx - own)} ${at(cy - own * 0.7)} L ${at(cx)} ${at(cy + own * 0.1)} L ${at(cx + own)} ${at(cy - own * 0.7)}" fill="none" stroke="${ink}" ${stroke(1)}/>`);
        else if (node.sign === "timer") out.push(`<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(own * 1.1)}" fill="none" stroke="${ink}" ${stroke(1)}/><path d="M ${at(cx)} ${at(cy - own * 0.8)} V ${at(cy)} H ${at(cx + own * 0.6)}" fill="none" stroke="${ink}" ${stroke(1)}/>`);
        else if (node.sign === "terminate") out.push(`<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(r * 0.6)}" fill="${ink}"/>`);
        else if (node.sign && SIGNS[node.sign]) out.push(`<text x="${at(cx)}" y="${at(cy)}" dy="0.36em" text-anchor="middle" font-size="${at(r)}" fill="${ink}">${SIGNS[node.sign]}</text>`);
      }
      out.push("</g></g>");
      // An event's name stands below it: its figures stand above.
      const boxed = node.kind === "task" || node.kind === "subprocess" || holdsName(node, part.box, unit);
      if (told?.figure) pills.push(pill(cx, boxed ? y + h : y - 5 * unit, told.figure, paper, soft, line));
      if (told?.wait) pills.push(pill(cx, boxed ? y : y - (told.figure ? 20 : 5) * unit, told.wait, paper, ink, ink));
      if (told?.wrong) pills.push(pill(cx, part.over ?? (boxed ? told.wait ? y - 16 * unit : y : y - (told.wait ? told.figure ? 35 : 20 : told.figure ? 20 : 5) * unit), told.wrong, accentDeep, paper, accentDeep));
    }
  }
  return out.join("") + pills.join("");
}
