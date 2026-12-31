// Round RM: a process drawn on a slide of a presentation (.pptx) as boxes and lines.
import type { Point, Sketch, SketchBox, SketchLine, SketchShape } from "./drawing-sketch";
import { attribute, child, localName, nodesOf, partXml, relationKind, relationsOf, textOf, within, type OfficeFile, type XmlNode } from "./office-template";

/** The units of an Office drawing in one point of the screen. */
const UNITS = 9525;
/** From what a group counts to the slide. */
interface Frame { x: number; y: number; left: number; top: number; wide: number; high: number; }

const numberOf = (node: XmlNode | null, name: string) => Number(attribute(node, name) ?? 0) || 0;
const wordsOf = (node: XmlNode | null): string => [...within(node, "p")].map((line) => nodesOf(line).map((own) => localName(own.name) === "br" ? "\n" : /^(?:r|fld)$/.test(localName(own.name)) ? textOf(child(own, "t") ?? "") : "").join("")).filter(Boolean).join("\n").trim();
const SHAPES: [RegExp, SketchShape][] = [[/^(?:diamond|flowChartDecision|flowChartOr|flowChartSummingJunction)$/, "diamond"], [/^(?:ellipse|flowChartTerminator|donut)$/, "round"], [/^flowChart(?:Connector|OffpageConnector)$/, "link"], [/^(?:hexagon|flowChartPreparation)$/, "hexagon"],
  [/^flowChart(?:Document|Multidocument)$/, "paper"], [/^(?:can|flowChartMagnetic\w*|flowChartOnlineStorage)$/, "store"], [/Callout\d?$|^(?:foldedCorner|leftBrace|rightBrace|bracePair|bracketPair)$/, "note"]];
/** A thick arrow drawn as a shape: which way it points before it is turned. */
const BLOCK_ARROWS: Record<string, [Point, Point]> = { rightArrow: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], notchedRightArrow: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], stripedRightArrow: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], leftArrow: [{ x: 1, y: 0.5 }, { x: 0, y: 0.5 }], downArrow: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], upArrow: [{ x: 0.5, y: 1 }, { x: 0.5, y: 0 }] };

/** The slides of a presentation, in their order. */
export async function slideSketches(file: OfficeFile): Promise<Sketch[]> {
  const relations = new Map((await relationsOf(file, file.main)).map((own) => [own.id, own])), all: Sketch[] = [];
  const shown = nodesOf(child(await partXml(file, file.main), "sldIdLst")).flatMap((own) => { const id = /\s[^\s=:]+:id\s*=\s*["']([^"']*)["']/.exec(own.attributes)?.[1], relation = id === undefined ? undefined : relations.get(id); return relation && relationKind(relation) === "slide" ? [relation.target] : []; });
  for (const part of shown) if (file.parts.has(part)) all.push(slideSketch(child(await partXml(file, part), "cSld", "spTree")));
  return all;
}

function slideSketch(tree: XmlNode | null): Sketch {
  const boxes: SketchBox[] = [], lines: SketchLine[] = [], chain: SketchBox[] = [];
  let name = "", made = 0;
  const walk = (holder: XmlNode | null, frame: Frame) => {
    for (const node of nodesOf(holder)) {
      const kind = localName(node.name);
      if (!/^(?:sp|cxnSp|grpSp|pic|graphicFrame)$/.test(kind)) continue;
      const about = nodesOf(node).find((own) => /^nv/.test(localName(own.name))) ?? null, id = attribute(child(about, "cNvPr"), "id") ?? `shape ${++made}`, looks = child(node, kind === "grpSp" ? "grpSpPr" : "spPr"), spot = child(looks, "xfrm") ?? child(node, "xfrm"), text = kind === "sp" ? wordsOf(child(node, "txBody")) : "";
      const holds = child(about, "nvPr", "ph");
      if (/^(?:title|ctrTitle)$/.test(attribute(holds, "type") ?? "")) { name ||= text; continue; }
      if (attribute(child(about, "cNvPr"), "hidden") === "1" || !spot || /^(?:sldNum|dt|ftr)$/.test(attribute(holds, "type") ?? "")) continue;
      const off = child(spot, "off"), ext = child(spot, "ext"), w = numberOf(ext, "cx") * frame.wide, h = numberOf(ext, "cy") * frame.high, x = frame.x + (numberOf(off, "x") - frame.left) * frame.wide, y = frame.y + (numberOf(off, "y") - frame.top) * frame.high;
      if (kind === "grpSp") {
        const from = child(spot, "chOff"), size = child(spot, "chExt"), cx = numberOf(size, "cx"), cy = numberOf(size, "cy");
        walk(node, { x, y, left: numberOf(from, "x"), top: numberOf(from, "y"), wide: cx ? w / cx : frame.wide, high: cy ? h / cy : frame.high });
        continue;
      }
      const angle = numberOf(spot, "rot") / 60000 * Math.PI / 180, middle = { x: x + w / 2, y: y + h / 2 }, flip = { x: attribute(spot, "flipH") === "1", y: attribute(spot, "flipV") === "1" }, preset = attribute(child(looks, "prstGeom"), "prst") ?? "rect";
      /** A point of the shape, given in parts of its width and height, on the slide. */
      const at = (px: number, py: number): Point => { const dx = ((flip.x ? 1 - px : px) - 0.5) * w, dy = ((flip.y ? 1 - py : py) - 0.5) * h; return { x: (middle.x + dx * Math.cos(angle) - dy * Math.sin(angle)) / UNITS, y: (middle.y + dx * Math.sin(angle) + dy * Math.cos(angle)) / UNITS }; };
      if (kind === "cxnSp" || /^(?:line|straightConnector1|bentConnector\d|curvedConnector\d)$/.test(preset)) {
        const tie = child(about, "cNvCxnSpPr"), line = child(looks, "ln"), arrow = (end: string) => !/^(?:none|)$/.test(attribute(child(line, end), "type") ?? ""), from = attribute(child(tie, "stCxn"), "id"), to = attribute(child(tie, "endCxn"), "id"), dash = attribute(child(line, "prstDash"), "val");
        const bend = numberOf([...within(child(looks, "prstGeom"), "gd")][0] ?? null, "x") || Number(/val\s+(-?\d+)/.exec(attribute([...within(child(looks, "prstGeom"), "gd")][0], "fmla") ?? "")?.[1] ?? 50000) / 100000;
        const bends = /^(?:bent|curved)Connector2$/.test(preset) ? [at(1, 0)] : /^(?:bent|curved)Connector3$/.test(preset) ? [at(bend, 0), at(bend, 1)] : [];
        lines.push({ id, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), points: [at(0, 0), ...bends, at(1, 1)], text: "", dashed: !!dash && dash !== "solid", arrow: { start: arrow("headEnd"), end: arrow("tailEnd") } });
        continue;
      }
      const block = BLOCK_ARROWS[preset];
      if (block) { lines.push({ id, points: block.map((point) => at(point.x, point.y)), text, arrow: { start: false, end: true } }); continue; }
      const quarter = Math.abs(Math.sin(angle)) > 0.9, size = quarter ? { w: h, h: w } : { w, h }, line = child(looks, "ln");
      const bare = preset === "rect" && (attribute(child(about, "cNvSpPr"), "txBox") === "1" || !child(node, "style")) && !["solidFill", "gradFill", "pattFill", "blipFill"].some((fill) => child(looks, fill)) && (!line || !!child(line, "noFill"));
      const box: SketchBox = { id, text, shape: kind !== "sp" ? "picture" : bare ? "text" : SHAPES.find(([names]) => names.test(preset))?.[1] ?? "box", x: (middle.x - size.w / 2) / UNITS, y: (middle.y - size.h / 2) / UNITS, w: size.w / UNITS, h: size.h / UNITS };
      if (box.shape === "box" && preset === "roundRect" && Number(/val\s+(\d+)/.exec(attribute([...within(child(looks, "prstGeom"), "gd")][0], "fmla") ?? "")?.[1] ?? 0) >= 40000) box.shape = "round";
      boxes.push(box);
      if (/^(?:homePlate|chevron)$/.test(preset) && text) chain.push(box);
    }
  };
  walk(tree, { x: 0, y: 0, left: 0, top: 0, wide: 1, high: 1 });
  // A row of arrow-shaped boxes leads from left to right without a line between them.
  if (!lines.length && chain.length > 2) chain.sort((a, b) => a.x - b.x).slice(1).forEach((box, at) => { if (Math.abs(box.y - chain[at].y) < box.h / 2) lines.push({ id: `next ${at}`, from: chain[at].id, to: box.id, points: [{ x: chain[at].x + chain[at].w, y: chain[at].y + chain[at].h / 2 }, { x: box.x, y: box.y + box.h / 2 }], text: "", arrow: { start: false, end: true } }); });
  return { name, boxes, lines };
}
