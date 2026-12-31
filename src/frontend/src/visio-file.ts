// Round RM: the pages of a Visio file (.vsdx) as boxes and lines.
//
// A .vsdx is a zip of XML: a part a page with its shapes, one a "master" for the stencil each shape was dragged from. What a
// shape does not say itself its master says: its size, its arrow, its name ("Decision", the same in every language). Other
// programs write the format too (draw.io, Lucidchart), without masters: there its outline tells a diamond from a box.
import type { Point, Sketch, SketchBox, SketchLine, SketchShape } from "./drawing-sketch";
import { attribute, child, localName, nodesOf, partXml, relationKind, relationsOf, relationsPart, textOf, type OfficeFile, type XmlNode } from "./office-template";

/** Inches to the points a screen shows. */
const PER_INCH = 96;
interface Master { name: string; shape: XmlNode | null; byId: Map<string, XmlNode>; }

const cellIn = (node: XmlNode | null | undefined, name: string): string | undefined => { for (const own of nodesOf(node)) if (localName(own.name) === "Cell" && attribute(own, "N") === name) return attribute(own, "V"); return undefined; };
const sections = (node: XmlNode | null | undefined, name: string) => nodesOf(node).filter((own) => localName(own.name) === "Section" && attribute(own, "N") === name);
const shapesIn = (node: XmlNode | null | undefined) => nodesOf(child(node, "Shapes")).filter((own) => localName(own.name) === "Shape");
const wordsOf = (node: XmlNode | null | undefined): string => { const own = child(node, "Text"); return own ? textOf(own).replace(/\r\n?/g, "\n").trim() : ""; };

/** What a stencil's name says is drawn. BPMN's stencils are named by its words. */
const NAMES: [RegExp, SketchShape][] = [
  [/swim ?lane|\blane\b|cff container|\bpool\b|\bband\b|phase(?! list)|separator|container|group box/i, "frame"], [/decision|gateway|\bdiamond\b|entscheidung/i, "diamond"], [/annotation|callout|\bnote\b|comment/i, "note"],
  [/on-page|off-page/i, "link"], [/start|\bend\b|terminat|terminal|event|ellipse|circle|\boval\b|stadium/i, "round"], [/data ?base|data ?store|external data|direct data|stored data|cylinder|\bcan\b/i, "store"], [/document|data object/i, "paper"],
  [/hexagon|preparation/i, "hexagon"], [/fork|join|transition \(|parallel mode/i, "bar"], [/^(?:and|xor|or)$/i, "diamond"], [/process|task|activity|subprocess|operation|rectangle|square|box|function|\bdata\b|card|manual|display|delay/i, "box"]];
/** Shapes that are part of the page and no part of the process. */
const NOT_DRAWN = /list$|title block|border|background|legend|\btitle\b|watermark|page number/i;

/** What an outline is: "round" for an ellipse, "diamond" for four lines between the middles of the sides. */
function outline(geometry: XmlNode[], w: number, h: number): SketchShape | null {
  const rows = geometry.flatMap((section) => nodesOf(section).filter((own) => localName(own.name) === "Row" && attribute(own, "Del") !== "1"));
  if (rows.some((row) => attribute(row, "T") === "Ellipse")) return "round";
  const share = (row: XmlNode) => { const own = attribute(row, "T") ?? "", x = Number(cellIn(row, "X")), y = Number(cellIn(row, "Y")); return /^Rel/.test(own) ? { x, y } : { x: x / (w || 1), y: y / (h || 1) }; };
  const points = rows.filter((row) => /^(?:Rel)?(?:MoveTo|LineTo)$/.test(attribute(row, "T") ?? "")).map(share), middle = ({ x, y }: Point) => Math.abs(x - 0.5) < 0.02 && (Math.abs(y) < 0.02 || Math.abs(y - 1) < 0.02) || Math.abs(y - 0.5) < 0.02 && (Math.abs(x) < 0.02 || Math.abs(x - 1) < 0.02);
  if (rows.length === points.length && points.length >= 4 && points.length <= 5 && points.every(middle)) return "diamond";
  // Two straight sides with half circles at the ends.
  return rows.filter((row) => /ArcTo$/.test(attribute(row, "T") ?? "")).length === 2 && points.length <= 3 && w > 1.3 * h ? "round" : null;
}

const GATES: [RegExp, NonNullable<SketchBox["bpmn"]>["kind"], string][] = [[/event/i, "events", "eventBasedGateway"], [/parallel/i, "parallel", "parallelGateway"], [/inclusive/i, "inclusive", "inclusiveGateway"], [/complex/i, "complex", "complexGateway"]];
const SIGNS: [RegExp, string][] = [[/message/i, "message"], [/timer/i, "timer"], [/error/i, "error"], [/signal/i, "signal"], [/conditional|rule/i, "conditional"], [/terminate/i, "terminate"], [/escalation/i, "escalation"], [/cancel/i, "cancel"], [/compensation/i, "compensate"], [/link/i, "link"], [/multiple/i, "multiple"]];

/** The pages of a .vsdx, in their order. */
export async function visioSketches(file: OfficeFile): Promise<Sketch[]> {
  const document = [...file.parts.keys()].find((part) => /(?:^|\/)visio\/document\.xml$/i.test(part)), parts = document ? await relationsOf(file, document) : [];
  const listed = async (kind: "masters" | "pages") => {
    const part = parts.find((own) => relationKind(own) === kind)?.target ?? [...file.parts.keys()].find((own) => own.toLowerCase() === `visio/${kind}/${kind}.xml`);
    if (!part || !file.parts.has(part)) return [];
    const relations = file.parts.has(relationsPart(part)) ? new Map((await relationsOf(file, part)).map(({ id, target }) => [id, target])) : new Map<string, string>();
    return nodesOf(await partXml(file, part)).map((node) => { const id = attribute(child(node, "Rel"), "id"); return { node, part: id === undefined ? undefined : relations.get(id) }; });
  };
  const masters = new Map<string, Master>();
  for (const { node, part } of await listed("masters")) {
    const id = attribute(node, "ID");
    if (id === undefined) continue;
    const shape = part && file.parts.has(part) ? shapesIn(await partXml(file, part))[0] ?? null : null, byId = new Map<string, XmlNode>(), keep = (own: XmlNode) => { byId.set(attribute(own, "ID") ?? "", own); shapesIn(own).forEach(keep); };
    if (shape) keep(shape);
    masters.set(id, { name: attribute(node, "NameU") ?? attribute(node, "Name") ?? "", shape, byId });
  }
  const pages: Sketch[] = [];
  for (const { node, part } of await listed("pages")) {
    if (!part || !file.parts.has(part) || attribute(node, "Background") === "1") continue;
    const name = attribute(node, "Name") ?? "", high = Number(cellIn(child(node, "PageSheet"), "PageHeight")) || 0;
    pages.push(pageSketch(await partXml(file, part), /^(?:page|zeichenblatt|seite|página|pagina|feuille|blad|sida|strona|页|ページ)\s*-?\s*\d*$/iu.test(name.trim()) ? "" : name, high, masters));
  }
  return pages;
}

function pageSketch(page: XmlNode, name: string, high: number, masters: ReadonlyMap<string, Master>): Sketch {
  const boxes: SketchBox[] = [], lines: SketchLine[] = [], glued = new Map<string, { from?: string; to?: string }>(), stands = new Map<string, string>();
  for (const own of nodesOf(child(page, "Connects"))) {
    const line = attribute(own, "FromSheet"), to = attribute(own, "ToSheet"), end = attribute(own, "FromCell") ?? "";
    if (line === undefined || to === undefined || !/^(?:Begin|End)/.test(end)) continue;
    const held = glued.get(line) ?? {};
    held[end.startsWith("Begin") ? "from" : "to"] = to;
    glued.set(line, held);
  }
  const place = (x: number, y: number): Point => ({ x: x * PER_INCH, y: (high - y) * PER_INCH });
  /** `at`: where the lower left corner of what holds the shape lies on the page. */
  const walk = (shape: XmlNode, at: Point, master: Master | null, over: SketchBox | null) => {
    const id = attribute(shape, "ID") ?? "", own = masters.get(attribute(shape, "Master") ?? "") ?? null, from = own ?? master, base = own ? own.shape : master?.byId.get(attribute(shape, "MasterShape") ?? "") ?? null;
    const cell = (key: string) => cellIn(shape, key) ?? cellIn(base, key), value = (key: string, otherwise = 0) => { const said = cell(key), read = Number(said); return said !== undefined && said !== "" && Number.isFinite(read) ? read : otherwise; };
    if (attribute(shape, "Del") === "1") return;
    const called = own?.name ?? (attribute(shape, "NameU") ?? attribute(shape, "Name") ?? "").replace(/\.\d+$/, ""), text = wordsOf(shape), more = { text: "" };
    if (cell("BeginX") !== undefined && cell("EndX") !== undefined) {
      const w = value("Width"), h = value("Height"), pin = { x: at.x + value("PinX"), y: at.y + value("PinY") }, low = { x: pin.x - value("LocPinX", w / 2), y: pin.y - value("LocPinY", h / 2) }, turned = Math.abs(value("Angle")) > 1e-6;
      const begin = place(at.x + value("BeginX"), at.y + value("BeginY")), end = place(at.x + value("EndX"), at.y + value("EndY"));
      const rows = sections(shape, "Geometry").slice(0, 1).flatMap((section) => nodesOf(section).filter((row) => localName(row.name) === "Row" && attribute(row, "T") === "LineTo")), bends = turned ? [] : rows.slice(0, -1).flatMap((row) => { const x = cellIn(row, "X"), y = cellIn(row, "Y"); return x === undefined || y === undefined ? [] : [place(low.x + Number(x), low.y + Number(y))]; });
      const label = !turned && cellIn(shape, "TxtPinX") !== undefined ? place(low.x + value("TxtPinX"), low.y + value("TxtPinY")) : undefined, tie = glued.get(id), dashed = value("LinePattern", 1) > 1;
      lines.push({ id, ...tie, points: [begin, ...bends, end], text, ...(label ? { label } : {}), dashed, arrow: { start: value("BeginArrow") > 0, end: value("EndArrow") > 0 }, ...(/association/i.test(called) ? { kind: "note" as const } : /message flow/i.test(called) ? { kind: "message" as const } : {}) });
      return;
    }
    let w = Math.abs(value("Width")), h = Math.abs(value("Height"));
    const pin = { x: at.x + value("PinX"), y: at.y + value("PinY") }, low = { x: pin.x - value("LocPinX", w / 2), y: pin.y - value("LocPinY", h / 2) }, inner = shapesIn(shape);
    const quarter = Math.abs(Math.abs(value("Angle")) - Math.PI / 2) < 0.01, middle = { x: low.x + w / 2, y: low.y + h / 2 };
    if (quarter) { [w, h] = [h, w]; Object.assign(middle, { x: pin.x, y: pin.y }); }
    if (NOT_DRAWN.test(called) && !text) { for (const other of inner) walk(other, low, from, over); return; }
    // The words of a lane or a symbol made of parts stand in one of the parts.
    const said = (node: XmlNode): string => { for (const other of shapesIn(node)) { const words = wordsOf(other) || said(other); if (words) return words; } return ""; };
    const lineless = cell("LinePattern") === "0" && !sections(shape, "Geometry").some((section) => cellIn(section, "NoFill") !== "1" && cell("FillPattern") !== "0" && cell("FillForegnd") !== undefined);
    const named = NAMES.find(([words]) => words.test(called))?.[1], geometry = sections(shape, "Geometry").length ? sections(shape, "Geometry") : sections(base, "Geometry");
    const symbol = !!named || inner.some((other) => masters.get(attribute(shape, "Master") ?? "")?.byId.has(attribute(other, "MasterShape") ?? ""));
    more.text = text || (inner.length && (symbol || !inner.some((other) => wordsOf(other) && cellIn(other, "BeginX") === undefined && attribute(other, "MasterShape") === undefined)) ? said(shape) : "");
    let shapeIs: SketchShape = named ?? outline(geometry, value("Width"), value("Height")) ?? (attribute(shape, "Type") === "Foreign" ? "picture" : attribute(shape, "Type") === "Group" && !symbol ? "frame" : lineless ? "text" : "box");
    if (shapeIs === "box" && !named && !geometry.length && !own && attribute(shape, "Type") !== "Group" && !(w > 0 && cell("LinePattern") !== "0")) shapeIs = "text";
    const corner = place(middle.x - w / 2, middle.y + h / 2), box: SketchBox = { id, text: more.text, shape: shapeIs, x: corner.x, y: corner.y, w: w * PER_INCH, h: h * PER_INCH };
    const prop = (key: RegExp) => { for (const node of [shape, base]) for (const section of [...sections(node, "Property"), ...sections(node, "Prop")]) for (const row of nodesOf(section)) if (key.test(attribute(row, "N") ?? "")) { const said = cellIn(row, "Value"); if (said) return said; } return ""; };
    if (/gateway/i.test(called)) { const kind = `${called} ${prop(/gateway/i)} ${prop(/marker/i)}`.replace(/^gateway/i, ""), found = GATES.find(([words]) => words.test(kind)); box.bpmn = { kind: found?.[1] ?? "exclusive", element: found?.[2] ?? "exclusiveGateway" }; }
    else if (/\bevent\b/i.test(called) && shapeIs === "round") {
      const kind = `${called} ${prop(/eventtype/i)}`, sign = SIGNS.find(([words]) => words.test(`${prop(/trigger/i)} ${called}`))?.[1];
      box.bpmn = { ...(/start/i.test(kind) ? { kind: "start" as const, element: "startEvent" } : /\bend/i.test(kind) ? { kind: "end" as const, element: "endEvent" } : { kind: "event" as const, element: "intermediateCatchEvent" }), ...(sign ? { sign } : {}) };
    }
    if (shapeIs === "frame" && over === null && !box.text && !named && !(w > 0 && h > 0)) { for (const other of inner) walk(other, low, from, over); return; }
    boxes.push(box);
    if (over && over.shape !== "frame") stands.set(id, over.id);
    // The parts of one symbol are no boxes of their own.
    if (!symbol || shapeIs === "frame") for (const other of inner) if (!(symbol && attribute(other, "MasterShape") !== undefined)) walk(other, low, from, box);
    if (symbol && shapeIs !== "frame") { const keep = (node: XmlNode) => { for (const other of shapesIn(node)) { stands.set(attribute(other, "ID") ?? "", id); keep(other); } }; keep(shape); }
  };
  for (const shape of shapesIn(page)) walk(shape, { x: 0, y: 0 }, null, null);
  // An arrow glued to a part of a symbol is tied to the symbol.
  const drawn = new Set(boxes.map(({ id }) => id)), up = (id: string | undefined): string | undefined => { let at = id; while (at !== undefined && !drawn.has(at)) at = stands.get(at); return at ?? id; };
  for (const line of lines) { if (line.from !== undefined) line.from = up(line.from); if (line.to !== undefined) line.to = up(line.to); }
  return { name, boxes, lines };
}
