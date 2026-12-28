// Round LM-C246: a map of the report as shapes of PowerPoint. It was a picture: a step's name could not be put in plain
// words there, and nobody could move a box or take out a path that is not talked about. Each step is a box with its
// name and figure in it, each path an arrow. An arrow from a box to one right above or below is tied to both and follows
// them; those that go round other steps are lines whose points can be moved.

import { pathPoints } from "./edge-labels";
import type { GraphLayout, ViewBox } from "./layout";
import { xmlEscape } from "./sheet-export";
import type { Paint } from "./template-colours";

/** A map as it is drawn, in its own pixels. */
export interface MapDrawing {
  fit: ViewBox;
  /** It runs from left to right. */
  across?: boolean;
  /** Its boxes by their middle; `end`: the case's start or end. */
  boxes: { id: number; name: string; figure: string | null; end: boolean; x: number; y: number; w: number; h: number }[];
  paths: (Pick<GraphLayout["edges"][number], "source" | "target" | "path" | "width" | "opacity"> & { figure: string; /** Where the figure begins, and its middle; null where none are written. */ at: { x: number; y: number } | null })[];
}

/** More shapes than these make a slide slow to work with, and nobody would move them one by one. */
const MOST_SHAPES = 400;
export const drawnAsShapes = ({ boxes, paths }: MapDrawing): boolean => boxes.length + paths.length * (paths.some(({ at }) => at) ? 2 : 1) <= MOST_SHAPES;

/** How a map looks on a slide: its colours as they are written there, and how much wider than Calibri's its letters are. */
export interface MapLook { ink: string; soft: string; /** The text on what is filled with `ink`. */ paper: string; /** Behind the figures at the paths; null where it is a picture. */ behind: string | null; box: string; paint: Paint; letter: number; }

const EMU = 12_700, COPPER = "#b04a1e";
/** Sizes of type in the map's pixels: Calibri's letters are smaller and narrower than those the boxes are measured with. */
const NAME = 13.5, FIGURE = 11.5;
/** A step aside of less (px) is none; and a path thicker than this has a head as wide as on the map, not three times its width. */
const LEFT_OUT = 0.5, THICK = 3.4;

interface Frame { x1: number; y1: number; x2: number; y2: number; }
/** The four sides' middles, which PowerPoint offers for any box, before those the map's arrows end at. */
const SIDES: readonly (readonly [x: number, y: number, angle: number])[] = [[0.5, 0, 270], [0, 0.5, 180], [0.5, 1, 90], [1, 0.5, 0]];

/** The map as one group of shapes, `scale` points a pixel, its upper left corner at `left`, `top` (points); `first`: the lowest number free for its shapes, which take `count` of them. */
export function mapShapes(map: MapDrawing, look: MapLook, { left, top, scale, first, alt }: { left: number; top: number; scale: number; first: number; alt: string }): { xml: string; count: number } {
  const emu = (points: number) => Math.round(points * EMU), long = (pixels: number) => Math.round(pixels * scale * EMU);
  const x = (own: number) => emu(left) + long(own - map.fit.x), y = (own: number) => emu(top) + long(own - map.fit.y);
  const size = (pixels: number) => Math.max(100, Math.round(pixels * scale * 100 / Math.max(1, look.letter)));
  const ids = new Map(map.boxes.map(({ id }, at) => [id, first + 1 + at])), named = new Map(map.boxes.map((box) => [box.id, box]));
  const held: Frame = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const within = (own: Frame) => { held.x1 = Math.min(held.x1, own.x1); held.y1 = Math.min(held.y1, own.y1); held.x2 = Math.max(held.x2, own.x2); held.y2 = Math.max(held.y2, own.y2); };
  let next = first + 1 + map.boxes.length;

  /** Where on a box arrows end, beyond its sides' middles: as shares of its width and height. */
  const sites = new Map<number, [x: number, y: number, angle: number][]>(map.boxes.map(({ id }) => [id, []]));
  const site = (id: number, at: { x: number; y: number }, further: boolean) => {
    const box = named.get(id)!, list = sites.get(id)!;
    if (map.across) return SIDES.length - 1 + list.push([further ? 1 : 0, (at.y - box.y) / box.h + 0.5, further ? 0 : 180]);
    return SIDES.length - 1 + list.push([(at.x - box.x) / box.w + 0.5, further ? 1 : 0, further ? 90 : 270]);
  };

  const arrow = (width: number, opacity: number) => `<a:ln w="${Math.max(6_350, long(width))}"><a:solidFill>${look.paint(COPPER, opacity)}</a:solidFill><a:round/><a:tailEnd type="triangle"${width > THICK ? ` w="sm" len="sm"` : ""}/></a:ln>`;
  const wayOf = (source: number, target: number) => xmlEscape(source === target ? `${named.get(source)!.name} again` : `${named.get(source)!.name} to ${named.get(target)!.name}`);
  const arrows = map.paths.filter(({ source, target }) => named.has(source) && named.has(target)).map(({ source, target, path, width, opacity }) => {
    const points = pathPoints(path), from = points[0], to = points[points.length - 1], id = next++, name = `Path: ${wayOf(source, target)}`;
    const parts = [...path.matchAll(/([MCL])([^MCL]*)/g)].map(([, kind, numbers]) => ({ kind, n: (numbers.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number) }));
    // LibreOffice leads an arrow that is tied to boxes standing apart once around one of them: those are lines too.
    const start = named.get(source)!, end = named.get(target)!, over = (at: { x: number; y: number }, box: { x: number; y: number; w: number; h: number }) => map.across ? Math.abs(at.y - box.y) <= box.h / 2 : Math.abs(at.x - box.x) <= box.w / 2;
    if (source !== target && parts.length === 2 && (over(from, end) || over(to, start))) {
      // To the box above or below: a connector, which is drawn from left to right and turned here to run down or up.
      // On a map from left to right it runs as it is drawn, mirrored where it goes back or up.
      const on = map.across ? to.x > from.x : to.y > from.y, down = to.y > from.y, dx = long(to.x - from.x), dy = Math.abs(long(to.y - from.y)), straight = Math.abs(map.across ? to.y - from.y : to.x - from.x) < LEFT_OUT;
      const middleX = (x(from.x) + x(to.x)) / 2, middleY = (y(from.y) + y(to.y)) / 2, [wide, high] = map.across ? [Math.abs(dx), straight ? 0 : dy] : straight ? [0, dy] : [dy, Math.abs(dx)];
      const turned = map.across ? `${on ? "" : ` flipH="1"`}${down || straight ? "" : ` flipV="1"`}` : straight ? (down ? "" : ` flipV="1"`) : dx > 0 ? ` rot="16200000"${down ? ` flipH="1"` : ""}` : ` rot="5400000"${down ? "" : ` flipH="1"`}`;
      within({ x1: Math.min(x(from.x), x(to.x)), x2: Math.max(x(from.x), x(to.x)), y1: Math.min(y(from.y), y(to.y)), y2: Math.max(y(from.y), y(to.y)) });
      return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvCxnSpPr><a:stCxn id="${ids.get(source)}" idx="${site(source, from, on)}"/><a:endCxn id="${ids.get(target)}" idx="${site(target, to, !on)}"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${turned}><a:off x="${Math.round(middleX - wide / 2)}" y="${Math.round(middleY - high / 2)}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="${straight ? "straightConnector1" : "curvedConnector3"}"><a:avLst/></a:prstGeom>${arrow(width, opacity)}</p:spPr></p:cxnSp>`;
    }
    const own: Frame = { x1: x(Math.min(...points.map((point) => point.x))), x2: x(Math.max(...points.map((point) => point.x))), y1: y(Math.min(...points.map((point) => point.y))), y2: y(Math.max(...points.map((point) => point.y))) };
    within(own);
    const at = (n: readonly number[]) => n.reduce((all, value, i) => i % 2 ? all : `${all}<a:pt x="${x(value) - own.x1}" y="${y(n[i + 1]) - own.y1}"/>`, ""), wide = Math.max(1, own.x2 - own.x1), high = Math.max(1, own.y2 - own.y1);
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${own.x1}" y="${own.y1}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${wide}" h="${high}" fill="none">${parts.map(({ kind, n }) => { const of = { M: "moveTo", C: "cubicBezTo", L: "lnTo" }[kind]!; return `<a:${of}>${at(n)}</a:${of}>`; }).join("")}</a:path></a:pathLst></a:custGeom><a:noFill/>${arrow(width, opacity)}</p:spPr></p:sp>`;
  });

  const run = (words: string, pixels: number, color: string, bold = false) => `<a:r><a:rPr lang="en-GB" sz="${size(pixels)}"${bold ? ` b="1"` : ""}><a:solidFill>${color}</a:solidFill><a:latin typeface="+mn-lt"/></a:rPr><a:t>${xmlEscape(words)}</a:t></a:r>`;
  const line = (content: string, align = "ctr") => `<a:p><a:pPr marL="0" indent="0" algn="${align}"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>${content}</a:p>`;
  const text = (content: string, sides: number, wrap: "square" | "none") => `<p:txBody><a:bodyPr wrap="${wrap}" lIns="${long(sides)}" tIns="0" rIns="${long(sides)}" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content}</p:txBody>`;
  const boxes = map.boxes.map((box) => {
    const { id, name, figure, end } = box, wide = long(box.w), high = long(box.h), round = Math.round(end ? high / 2 : Math.min(long(6), high / 2)), own = { x1: x(box.x) - Math.round(wide / 2), y1: y(box.y) - Math.round(high / 2) }, joints = [...SIDES, ...sites.get(id)!];
    within({ ...own, x2: own.x1 + wide, y2: own.y1 + high });
    const corner = (atX: number, atY: number, from: number) => `<a:lnTo><a:pt x="${atX}" y="${atY}"/></a:lnTo><a:arcTo wR="${round}" hR="${round}" stAng="${from * 60_000}" swAng="5400000"/>`;
    // The places arrows end at are told as shares of the box, so they stay on its edge when it is made larger.
    const shape = `<a:custGeom><a:avLst/><a:gdLst>${joints.map(([atX, atY], at) => `<a:gd name="connsiteX${at}" fmla="*/ ${Math.round(atX * wide)} w ${wide}"/><a:gd name="connsiteY${at}" fmla="*/ ${Math.round(atY * high)} h ${high}"/>`).join("")}</a:gdLst><a:ahLst/><a:cxnLst>${joints.map(([, , angle], at) => `<a:cxn ang="${angle * 60_000}"><a:pos x="connsiteX${at}" y="connsiteY${at}"/></a:cxn>`).join("")}</a:cxnLst><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${wide}" h="${high}"><a:moveTo><a:pt x="0" y="${round}"/></a:moveTo><a:arcTo wR="${round}" hR="${round}" stAng="10800000" swAng="5400000"/>${corner(wide - round, 0, 270)}${corner(wide, high - round, 0)}${corner(round, high, 90)}<a:close/></a:path></a:pathLst></a:custGeom>`;
    const words = end ? line(run(name, FIGURE, look.paper)) : line(run(name, NAME, look.ink, true)) + (figure === null ? "" : line(run(figure, FIGURE, look.soft)));
    return `<p:sp><p:nvSpPr><p:cNvPr id="${ids.get(id)}" name="${xmlEscape(end ? name : `Step: ${name}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${own.x1}" y="${own.y1}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm>${shape}<a:solidFill>${end ? look.ink : look.box}</a:solidFill><a:ln w="${Math.max(6_350, long(1))}"><a:solidFill>${look.ink}</a:solidFill></a:ln></p:spPr>${text(words, 4, "square")}</p:sp>`;
  });

  const figures = map.paths.flatMap(({ source, target, figure, at }) => {
    if (!at || !named.has(source) || !named.has(target)) return [];
    const wide = long(figure.length * 6.2 + 1), high = long(12), own = { x1: x(at.x), y1: y(at.y) - Math.round(high / 2) };
    within({ ...own, x2: own.x1 + wide, y2: own.y1 + high });
    return [`<p:sp><p:nvSpPr><p:cNvPr id="${next++}" name="Cases: ${wayOf(source, target)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${own.x1}" y="${own.y1}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${look.behind ? `<a:solidFill>${look.behind}</a:solidFill>` : "<a:noFill/>"}</p:spPr>${text(line(run(figure, FIGURE, look.ink), "l"), 0, "none")}</p:sp>`];
  });

  const place = `x="${held.x1}" y="${held.y1}"`, extent = `cx="${held.x2 - held.x1}" cy="${held.y2 - held.y1}"`;
  return {
    count: next - first,
    xml: `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${first}" name="Map" descr="${xmlEscape(alt)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off ${place}/><a:ext ${extent}/><a:chOff ${place}/><a:chExt ${extent}/></a:xfrm></p:grpSpPr>${arrows.join("")}${boxes.join("")}${figures.join("")}</p:grpSp>`,
  };
}
