// Round RM: a page of draw.io (diagrams.net) as boxes and lines.
//
// The file is XML: a cell for each shape and arrow, its look in a "style" of words. Pages are often packed (deflated and written
// in letters), and a picture exported "with a copy of my diagram" carries the whole file in it.
import { attribute, child, localName, nodesOf, parseXml, within, type XmlNode } from "./office-template";
import { decodedMarkup } from "./markup-sheets";
import type { Point, Sketch, SketchBox, SketchLine } from "./drawing-sketch";

async function inflated(bytes: Uint8Array<ArrayBuffer>, how: CompressionFormat): Promise<string> { return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(how))).text(); }
const percentDecoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

/** The words of a label: markup with its entities, or plain text. */
export const labelText = (label: string, markup: boolean): string => !markup && !/<(?:br|div|p|b|i|u|font|span)\b[^>]*>/i.test(label) ? label : decodedMarkup(label.replace(/<(?:style|script)\b[\s\S]*?<\/(?:style|script)>/gi, "").replace(/<(?:br|\/?(?:div|p|li|tr|h\d|hr))\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")).replace(/\u00a0|\u200b/g, " ");

type Style = Map<string, string>;
function styleOf(text: string): Style {
  const own: Style = new Map();
  for (const part of text.split(";")) { const at = part.indexOf("="); if (at > 0) own.set(part.slice(0, at).trim(), part.slice(at + 1).trim()); else if (part.trim()) own.set(part.trim(), ""); }
  return own;
}
const numberOf = (value: string | undefined) => { const own = Number(value); return Number.isFinite(own) ? own : 0; };

const SIGNS: Record<string, string | undefined> = { message: "message", timer: "timer", conditional: "conditional", signal: "signal", escalation: "escalation", error: "error", cancel: "cancel", compensation: "compensate", link: "link", terminate: "terminate", terminate2: "terminate", multiple: "multiple" };
const GATES: Record<string, [NonNullable<SketchBox["bpmn"]>["kind"], string]> = { exclusive: ["exclusive", "exclusiveGateway"], parallel: ["parallel", "parallelGateway"], inclusive: ["inclusive", "inclusiveGateway"], complex: ["complex", "complexGateway"], events: ["events", "eventBasedGateway"] };

function bpmnOf(shape: string, style: Style): Pick<SketchBox, "shape" | "bpmn"> | null {
  const own = /^mxgraph\.bpmn\.(\w+)/.exec(shape)?.[1];
  if (!own) return null;
  const symbol = style.get("symbol") ?? "", outline = style.get("outline") ?? "", look = style.get("perimeter") ?? "";
  if (/^gateway/.test(own) || own === "shape" && /rhombus/i.test(look)) {
    const said = `${style.get("gwType") ?? ""} ${symbol}`, kind = /parallelmultiple|(?:^|\s)multiple/i.test(said) || /^boundInt|^eventInt|^standard/.test(outline) && /multiple/i.test(symbol) ? "events" : /parallel/i.test(said) ? "parallel" : /inclusive/i.test(said) || outline === "end" && symbol === "general" ? "inclusive" : /complex/i.test(said) ? "complex" : "exclusive";
    return { shape: "diamond", bpmn: { kind: GATES[kind][0], element: GATES[kind][1] } };
  }
  if (own === "event" || own === "shape" && /ellipse/i.test(look) || /^timer_start|^message_|^event_/.test(own)) {
    const sign = SIGNS[symbol] ?? (/timer/.test(own) ? "timer" : /message/.test(own) ? "message" : undefined), more = sign ? { sign } : {};
    if (outline === "end") return { shape: "round", bpmn: { kind: "end", element: "endEvent", ...more } };
    if (/^(?:eventInt|eventNonint|boundInt|boundNonint|throwing)$/.test(outline)) return { shape: "round", bpmn: { kind: "event", element: outline === "throwing" ? "intermediateThrowEvent" : "intermediateCatchEvent", ...more, ...(/Nonint$/.test(outline) ? { interrupting: false } : {}) } };
    return { shape: "round", bpmn: { kind: "start", element: "startEvent", ...more } };
  }
  if (/^data/.test(own)) return { shape: "paper" };
  if (/^data_?store/i.test(own)) return { shape: "store" };
  const again = ["isLoopStandard", "isLoopMultiParallel", "isLoopMultiSeq"].some((mark) => style.get(mark) === "1");
  return { shape: "box", bpmn: { kind: "task", element: "task", ...(again ? { repeats: true } : {}) } };
}

/** What a cell's style draws. */
function shapeOf(style: Style, box: { w: number; h: number }): Pick<SketchBox, "shape" | "bpmn"> {
  const shape = style.get("shape") ?? "", is = (...names: string[]) => names.some((name) => style.has(name) || shape === name), drawn = bpmnOf(shape, style), flow = /^mxgraph\.flowchart\.([\w-]+)/.exec(shape)?.[1];
  if (/^mxgraph\.bpmn\.data_?store/i.test(shape)) return { shape: "store" };
  if (drawn) return drawn;
  if (flow) return { shape: /^decision/.test(flow) ? "diamond" : /^(?:terminator|start_)/.test(flow) ? "round" : /reference$/.test(flow) ? "link" : /^annotation/.test(flow) ? "note" : /document|^paper_tape/.test(flow) ? "paper" : /^(?:database|stored_data|direct_data|sequential_data)/.test(flow) ? "store" : /^parallel_mode/.test(flow) ? "bar" : /^(?:or|summing_function)$/.test(flow) ? "diamond" : "box" };
  if (is("rhombus") || shape === "mxgraph.basic.rhombus") return { shape: "diamond" };
  if (is("swimlane", "table", "tableRow", "partialRectangle") && !style.has("text")) return { shape: "frame" };
  if (is("group")) return { shape: "frame" };
  if (is("note", "note2", "callout", "curlyBracket") || /annotation/.test(shape)) return { shape: "note" };
  if (is("text", "label") && !style.has("fillColor") || is("text")) return { shape: "text" };
  if (is("document")) return { shape: "paper" };
  if (is("cylinder", "cylinder3", "cylinder2", "datastore", "dataStorage")) return { shape: "store" };
  if (is("offPageConnector")) return { shape: "link" };
  if (is("hexagon")) return { shape: "hexagon" };
  if (is("image", "umlActor", "actor", "icon") || /^(?:image|stencil|mxgraph\.(?!basic|arrows))/.test(shape)) return { shape: "picture" };
  if (is("line") || Math.min(box.w, box.h) > 0 && Math.min(box.w, box.h) <= 12 && Math.max(box.w, box.h) >= 5 * Math.min(box.w, box.h)) return { shape: "bar" };
  if (is("ellipse", "doubleEllipse", "startState", "endState") || style.get("rounded") === "1" && numberOf(style.get("arcSize")) >= 40) return { shape: "round" };
  return { shape: "box" };
}

/** One page: `graph` is its mxGraphModel. */
export function graphSketch(graph: XmlNode, name: string): Sketch {
  interface Cell { id: string; node: XmlNode; label: string; style: Style; parent: string; geometry: XmlNode | null; }
  const cells = new Map<string, Cell>(), root = child(graph, "root") ?? graph;
  for (const own of nodesOf(root)) {
    const node = localName(own.name) === "mxCell" ? own : child(own, "mxCell");
    if (!node) continue;
    const id = attribute(own, "id") ?? attribute(node, "id"), style = styleOf(attribute(node, "style") ?? "");
    if (id === undefined) continue;
    let label = attribute(own, own === node ? "value" : "label") ?? attribute(node, "value") ?? "";
    if (own !== node && attribute(own, "placeholders") === "1") label = label.replace(/%([\w.-]+)%/g, (whole, key: string) => attribute(own, key) ?? whole);
    cells.set(id, { id, node, label: labelText(label, style.get("html") === "1"), style, parent: attribute(node, "parent") ?? "", geometry: child(node, "mxGeometry") });
  }
  const isEdge = ({ node }: Cell) => attribute(node, "edge") === "1", boxOf = ({ geometry }: Cell) => ({ x: numberOf(attribute(geometry, "x")), y: numberOf(attribute(geometry, "y")), w: numberOf(attribute(geometry, "width")), h: numberOf(attribute(geometry, "height")) });
  const hidden = (cell: Cell | undefined): boolean => !!cell && (attribute(cell.node, "visible") === "0" || hidden(cells.get(cell.parent)));
  /** Where a cell's own places are counted from. */
  const origin = (id: string, come = 0): Point => {
    const cell = cells.get(id);
    if (!cell || come > 50 || !cell.geometry || isEdge(cell)) return { x: 0, y: 0 };
    const above = origin(cell.parent, come + 1), own = boxOf(cell), over = cells.get(cell.parent);
    if (attribute(cell.geometry, "relative") === "1" && over?.geometry) { const size = boxOf(over), off = nodesOf(cell.geometry).find((point) => attribute(point, "as") === "offset"); return { x: above.x + own.x * size.w + numberOf(attribute(off, "x")), y: above.y + own.y * size.h + numberOf(attribute(off, "y")) }; }
    return { x: above.x + own.x, y: above.y + own.y };
  };
  const boxes: SketchBox[] = [], lines: SketchLine[] = [], placed = new Map<string, SketchBox>(), said = new Map<string, string[]>();
  for (const cell of cells.values()) {
    if (hidden(cell)) continue;
    if (attribute(cell.node, "vertex") === "1") {
      const over = cells.get(cell.parent);
      // Words on an arrow are a cell of their own that belongs to it.
      if (over && isEdge(over)) { if (cell.label.trim()) said.set(over.id, [...said.get(over.id) ?? [], cell.label]); continue; }
      const size = boxOf(cell), box: SketchBox = { id: cell.id, text: cell.label, ...origin(cell.id), w: size.w, h: size.h, ...shapeOf(cell.style, size) };
      if (box.shape === "frame" && (cell.style.has("swimlane") || /^table(?:Row)?$/.test(cell.style.get("shape") ?? ""))) box.across = cell.style.get("horizontal") === "0";
      if (cell.style.get("direction") && /^(?:north|south)$/.test(cell.style.get("direction")!)) { const at = { x: box.x + box.w / 2, y: box.y + box.h / 2 }; Object.assign(box, { x: at.x - box.h / 2, y: at.y - box.w / 2, w: box.h, h: box.w }); }
      boxes.push(box);
      placed.set(cell.id, box);
    }
  }
  for (const cell of cells.values()) {
    if (!isEdge(cell) || hidden(cell)) continue;
    const { style, geometry } = cell, base = origin(cell.parent), point = (node: XmlNode): Point => ({ x: base.x + numberOf(attribute(node, "x")), y: base.y + numberOf(attribute(node, "y")) });
    const from = attribute(cell.node, "source"), to = attribute(cell.node, "target"), a = from === undefined ? undefined : placed.get(from), b = to === undefined ? undefined : placed.get(to);
    const between = nodesOf(nodesOf(geometry).find((own) => attribute(own, "as") === "points")).map(point), end = (as: string) => { const own = nodesOf(geometry).find((node) => attribute(node, "as") === as); return own ? point(own) : undefined; };
    const start = a ? undefined : end("sourcePoint"), stop = b ? undefined : end("targetPoint");
    const tied = (key: "exit" | "entry", box: SketchBox | undefined): Point | undefined => box && style.has(`${key}X`) && style.has(`${key}Y`) ? { x: box.x + numberOf(style.get(`${key}X`)) * box.w, y: box.y + numberOf(style.get(`${key}Y`)) * box.h } : undefined;
    const isOrth = /orthogonal|elbow|entityRelation|segment|sideToSide|topToBottom/i.test(style.get("edgeStyle") ?? "");
    lines.push({ id: cell.id, ...(from !== undefined && cells.has(from) ? { from } : {}), ...(to !== undefined && cells.has(to) ? { to } : {}), points: edgeWay(a, b, start ?? tied("exit", a), stop ?? tied("entry", b), between, isOrth), text: [cell.label, ...said.get(cell.id) ?? []].filter((own) => own.trim()).join(" "),
      dashed: style.get("dashed") === "1", arrow: { start: (style.get("startArrow") ?? "none") !== "none" && !/^(?:oval|dash|diamond)/.test(style.get("startArrow")!), end: (style.get("endArrow") ?? "classic") !== "none" },
      ...(style.get("dashed") === "1" && /^(?:oval|circle)/.test(style.get("startArrow") ?? "") ? { kind: "message" as const } : {}) });
  }
  return { name, boxes, lines };
}

/** The way of an arrow whose middle the program works out when it draws it. */
function edgeWay(a: SketchBox | undefined, b: SketchBox | undefined, first: Point | undefined, last: Point | undefined, between: Point[], isOrth: boolean): Point[] {
  const middle = (box: SketchBox): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  // On the side of the box that looks to the next point of the way.
  const side = (box: SketchBox, to: Point): Point => {
    const at = middle(box), overX = to.x >= box.x && to.x <= box.x + box.w, overY = to.y >= box.y && to.y <= box.y + box.h;
    if (isOrth && overX) return { x: to.x, y: to.y < at.y ? box.y : box.y + box.h };
    if (isOrth && overY) return { x: to.x < at.x ? box.x : box.x + box.w, y: to.y };
    const dx = to.x - at.x, dy = to.y - at.y, part = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity);
    if (!Number.isFinite(part)) return at;
    return isOrth ? Math.abs(dx) / (box.w || 1) >= Math.abs(dy) / (box.h || 1) ? { x: dx < 0 ? box.x : box.x + box.w, y: at.y } : { x: at.x, y: dy < 0 ? box.y : box.y + box.h } : box.shape === "diamond" ? (() => { const own = 1 / (Math.abs(dx) / (box.w / 2 || 1) + Math.abs(dy) / (box.h / 2 || 1)); return { x: at.x + dx * own, y: at.y + dy * own }; })() : { x: at.x + dx * part, y: at.y + dy * part };
  };
  // Nothing said of its way: the page works it out as for any other (drawing-sketch.ts).
  if (!between.length && !(first && last)) { if (a && b && isOrth && !first && !last) return []; if (a && b && !isOrth) return [first ?? side(a, last ?? middle(b)), last ?? side(b, first ?? middle(a))]; }
  const start = first ?? (a ? side(a, between[0] ?? last ?? (b ? middle(b) : middle(a))) : undefined), end = last ?? (b ? side(b, between.at(-1) ?? first ?? (a ? middle(a) : middle(b))) : undefined);
  const way = [...(start ? [start] : []), ...between, ...(end ? [end] : [])];
  if (!isOrth || way.length < 2) return way;
  // Only its bends are written: the corners between them are drawn here.
  const out: Point[] = [way[0]];
  const leavesAcross = (box: SketchBox | undefined, at: Point) => !!box && (Math.abs(at.x - box.x) < 1 || Math.abs(at.x - box.x - box.w) < 1) && !(Math.abs(at.y - box.y) < 1 || Math.abs(at.y - box.y - box.h) < 1);
  let across = a ? leavesAcross(a, way[0]) : Math.abs(way[1].x - way[0].x) >= Math.abs(way[1].y - way[0].y);
  const lastAcross = b ? leavesAcross(b, way.at(-1)!) : null;
  for (let at = 1; at < way.length; at++) {
    const from = out.at(-1)!, to = way[at], dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y);
    if (dx >= 1 && dy >= 1) {
      if (at === way.length - 1 && lastAcross === across) { if (across) { const x = (from.x + to.x) / 2; out.push({ x, y: from.y }, { x, y: to.y }); } else { const y = (from.y + to.y) / 2; out.push({ x: from.x, y }, { x: to.x, y }); } }
      else { out.push(across ? { x: to.x, y: from.y } : { x: from.x, y: to.y }); across = !across; }
    } else if (dx >= 1 || dy >= 1) across = dx >= 1;
    out.push(to);
  }
  return out;
}

/** The pages of a draw.io file. */
export async function drawioSketches(text: string): Promise<Sketch[]> {
  const root = parseXml(text.slice(Math.max(0, text.search(/<(?:mxfile|mxGraphModel)\b/)))), graphs: Sketch[] = [];
  if (localName(root.name) === "mxGraphModel") return [graphSketch(root, "")];
  for (const page of within(root, "diagram")) {
    let graph = child(page, "mxGraphModel");
    if (!graph) {
      const packed = page.children.filter((own) => typeof own === "string").join("").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
      if (!packed) continue;
      const bytes = Uint8Array.from(atob(packed.replace(/\s+/g, "")), (letter) => letter.charCodeAt(0)), read = percentDecoded(await inflated(bytes, "deflate-raw"));
      graph = parseXml(read);
    }
    const own = attribute(page, "name") ?? "";
    // "Page-1", as every new file has it, is no name.
    graphs.push(graphSketch(graph, /^(?:page|seite|página|pagina|strona|sida|side|страница|ページ|第)\s*-?\s*\d*\s*页?$/iu.test(own.trim()) ? "" : own));
  }
  return graphs;
}

/** The draw.io file a picture carries: in an SVG as an attribute, in a PNG as a piece of text beside the picture; null where there is none. */
export async function drawioInPicture(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50) {
    const content = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*?\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(new TextDecoder().decode(bytes));
    const own = content && percentDecoded(decodedMarkup(content[1] ?? content[2]));
    return own && /<(?:mxfile|mxGraphModel)\b/.test(own) ? own : null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), latin = new TextDecoder("latin1");
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), type = latin.decode(bytes.subarray(at + 4, at + 8)), data = bytes.slice(at + 8, at + 8 + length), end = data.indexOf(0), key = end > 0 ? latin.decode(data.subarray(0, end)) : "";
    if (/^(?:tEXt|zTXt)$/.test(type) && /^mx(?:file|GraphModel)$/.test(key)) { const text = type === "tEXt" ? new TextDecoder().decode(data.subarray(end + 1)) : await inflated(data.slice(end + 2), "deflate"), own = percentDecoded(text); if (/<mx/.test(own)) return own; }
    at += 12 + length;
  }
  return null;
}
