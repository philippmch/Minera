// Round LM-C244: the colours of a PowerPoint or Word template, for the pictures of the report. They kept Minera's own on
// a company's slides, and on a dark slide each stood in a white box. The main colour, the ones that tell lines apart,
// the text's and the paper's are read from the template's theme; one that could not be told from the paper, or from
// another, is left out.

import { attribute, child, localName, nodesOf, type XmlNode } from "./office-template";
import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import { OTHER_TIMES_COLOR } from "./period-chart";
import type { ReportPicture } from "./report-pictures";

export interface PictureColours {
  /** The paper's; null where it is a picture and only its darkness can be told: `paper` then stands for it. */
  paper: string; ink: string; accent: string;
  /** For what is told apart by colour, as many as OBJECT_TYPE_COLORS. */
  series: readonly string[];
  /** Round LM-C245: the theme's own colours by what they look like ("#00695c" is "accent1"): a chart names them, and changes with the theme. */
  named: ReadonlyMap<string, string>;
  /** Words in a picture are written in the template's font, where the computer has it. */
  font: string;
}

type Rgb = readonly [number, number, number];
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const hexOf = (rgb: readonly number[]) => `#${rgb.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, "0")).join("")}`;
/** `much` of `to` in `from`. */
export const mixed = (from: string, to: string, much: number): string => { const a = rgbOf(from), b = rgbOf(to); return hexOf(a.map((part, at) => part + (b[at] - part) * much)); };
const linear = (part: number) => { const own = part / 255; return own <= 0.04045 ? own / 12.92 : ((own + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => { const [r, g, b] = rgbOf(hex).map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** How well one colour stands out from another: 1 not at all, 21 black on white. */
export const contrast = (a: string, b: string): number => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
/** How far apart two colours look (OKLab): 0.02 can just be seen, 0.1 told apart in a legend. */
export function apart(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, b] = rgbOf(hex).map(linear), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459085 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(...x.map((part, at) => part - y[at]));
}
const vivid = (hex: string) => { const own = rgbOf(hex); return Math.max(...own) - Math.min(...own) > 40; };

/** Lighter or darker by its lightness, as the format's lumMod and lumOff say. */
function relit(hex: string, by: (light: number) => number): string {
  const [r, g, b] = rgbOf(hex).map((part) => part / 255), high = Math.max(r, g, b), low = Math.min(r, g, b), wide = high - low, light = (high + low) / 2;
  const strong = wide === 0 ? 0 : wide / (1 - Math.abs(2 * light - 1)), hue = wide === 0 ? 0 : high === r ? ((g - b) / wide + 6) % 6 : high === g ? (b - r) / wide + 2 : (r - g) / wide + 4;
  const now = Math.min(1, Math.max(0, by(light))), chroma = strong * (1 - Math.abs(2 * now - 1)), x = chroma * (1 - Math.abs(hue % 2 - 1)), m = now - chroma / 2;
  return hexOf(([[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(hue) % 6]).map((part) => (part + m) * 255));
}

/** What the names of a theme's colours stand for on a master (its `clrMap`). */
export type ColourNames = ReadonlyMap<string, string>;
const USUAL: ColourNames = new Map([["bg1", "lt1"], ["tx1", "dk1"], ["bg2", "lt2"], ["tx2", "dk2"]]);

export function namedBy(map: XmlNode | null): ColourNames {
  return new Map([...USUAL.keys()].map((name) => [name, attribute(map, name) ?? USUAL.get(name)!]));
}

/** The colours of a theme, by name ("accent1"). */
export function themeColours(theme: XmlNode | null): Map<string, string> {
  return new Map(nodesOf(child(theme, "themeElements", "clrScheme")).flatMap((own) => { const hex = colourOf(nodesOf(own)[0] ?? null, new Map(), USUAL); return hex ? [[localName(own.name), hex] as const] : []; }));
}

/** A colour as it is written (srgbClr, sysClr, schemeClr, with what makes it lighter or darker). */
export function colourOf(node: XmlNode | null, theme: ReadonlyMap<string, string>, names: ColourNames): string | null {
  if (!node) return null;
  const said = attribute(node, "val") ?? "", kind = localName(node.name);
  const plain = kind === "srgbClr" ? said : kind === "sysClr" ? attribute(node, "lastClr") ?? (said === "window" ? "FFFFFF" : "000000") : kind === "schemeClr" ? theme.get(names.get(said) ?? said)?.slice(1) : undefined;
  if (!plain || !/^[\da-f]{6}$/i.test(plain)) return null;
  return nodesOf(node).reduce((hex, own) => {
    const much = Number(attribute(own, "val")) / 100_000;
    switch (Number.isFinite(much) ? localName(own.name) : "") {
      case "lumMod": return relit(hex, (light) => light * much);
      case "lumOff": return relit(hex, (light) => light + much);
      case "shade": return mixed("#000000", hex, much);
      case "tint": return mixed("#ffffff", hex, much);
      default: return hex;
    }
  }, `#${plain.toLowerCase()}`);
}

/** The colour behind a slide: of a run of colours the one between them; null where it is a picture, undefined where nothing is said. */
export function backdropOf(part: XmlNode, theme: ReadonlyMap<string, string>, names: ColourNames): string | null | undefined {
  const own = child(part, "cSld", "bg");
  if (!own) return undefined;
  const look = child(own, "bgPr"), reference = child(own, "bgRef");
  if (reference) return colourOf(nodesOf(reference)[0] ?? null, theme, names);
  const stops = nodesOf(child(look, "gradFill", "gsLst")).flatMap((stop) => colourOf(nodesOf(stop)[0] ?? null, theme, names) ?? []);
  return stops.length ? hexOf([0, 1, 2].map((at) => stops.reduce((sum, hex) => sum + rgbOf(hex)[at], 0) / stops.length)) : colourOf(nodesOf(child(look, "solidFill"))[0] ?? null, theme, names);
}

/** A colour that can be seen on `paper`: itself, or as much darker or lighter as it takes. */
function seen(hex: string, paper: string, least: number): string {
  const to = luminance(paper) > 0.18 ? "#000000" : "#ffffff";
  for (let much = 0; much < 1; much += 0.05) { const own = mixed(hex, to, much); if (contrast(own, paper) >= least) return own; }
  return to;
}

export function pictureColours(theme: ReadonlyMap<string, string>, { paper: said, ink: written, font = "" }: { paper?: string | null; ink?: string | null; font?: string }): PictureColours {
  const text = written ?? "#201d18", paper = said ?? (luminance(text) > 0.4 ? "#1a1a1a" : "#ffffff"), ink = seen(text, paper, 7);
  const accents = [1, 2, 3, 4, 5, 6].flatMap((at) => theme.get(`accent${at}`) ?? []);
  // The first colour that is one: templates of grey and black have theirs further back, or none.
  const accent = seen(accents.find((own) => vivid(own) && contrast(own, paper) >= 1.6) ?? accents.find(vivid) ?? (accents.length ? ink : "#b04a1e"), paper, 3);
  const series: string[] = [accent];
  for (const own of [...accents, ...OBJECT_TYPE_COLORS]) {
    const colour = seen(own, paper, 1.8);
    if (series.length < OBJECT_TYPE_COLORS.length && vivid(colour) && series.every((other) => apart(other, colour) >= 0.1)) series.push(colour);
  }
  // Fewer where too many are alike: the first ones again, between themselves and the text.
  for (let at = 0; series.length < OBJECT_TYPE_COLORS.length; at++) series.push(mixed(series[at], ink, 0.45));
  return { paper, ink, accent, series, font, named: new Map([6, 5, 4, 3, 2, 1].flatMap((at) => { const own = theme.get(`accent${at}`); return own ? [[own, `accent${at}`] as const] : []; })) };
}

/** The template's text colour, font and theme, for the pages of a Word document. */
export function documentColours(theme: XmlNode | null, font: string): PictureColours {
  const own = themeColours(theme);
  return pictureColours(own, { paper: "#ffffff", ink: own.get("dk1") ?? null, font });
}

/** The green of what was in time stays, and so does the copper of what was late beside it: they are read as such. */
const EARLY = "#3f7d4f", COPPER = "#b04a1e", STEP = "#c98a63";

/** What Minera's own colours are in a template's; `judged`: some of them say late or in time. */
export function recoloured({ paper, ink, accent, series }: PictureColours, judged: boolean): ReadonlyMap<string, string> {
  return new Map<string, string>([
    ["#201d18", ink], ["#6b655b", mixed(ink, paper, 0.3)], ["#d9d4c8", mixed(ink, paper, 0.8)], ["#fbf9f4", mixed(ink, paper, 0.96)],
    [COPPER, judged ? seen(COPPER, paper, 3) : accent], [EARLY, seen(EARLY, paper, 3)], [STEP, mixed(accent, paper, 0.35)], ["#e6c5b7", mixed(judged ? COPPER : accent, paper, 0.7)],
    ["#fff", paper], [OTHER_TIMES_COLOR.toLowerCase(), mixed(ink, paper, 0.6)], ...OBJECT_TYPE_COLORS.map((colour, at) => [colour.toLowerCase(), series[at]] as const),
  ]);
}

/** A picture of the report in a template's colours, on nothing: what it lies on shows through. */
export function inColours(source: ReportPicture, colours: PictureColours): ReportPicture {
  const own = recoloured(colours, source.svg.includes(EARLY)), { font } = colours;
  const svg = source.svg.replace(/(fill|stroke)="(#[\da-f]+)"/gi, (whole, name: string, hex: string) => { const to = own.get(hex.toLowerCase()); return to ? `${name}="${to}"` : whole; });
  return { ...source, clear: true, svg: font ? svg.replace(`font-family="`, `font-family="'${font.replace(/["'<>&]/g, "")}', `) : svg };
}

// --- charts (round LM-C245) ------------------------------------------------------------------------

/** Minera's colours as the theme of its own presentation names them, so a chart takes on the design picked in PowerPoint. */
const OWN_NAMED: ReadonlyMap<string, string> = new Map([[COPPER, `accent1`], ["#0072b2", "accent2"], ["#009e73", "accent3"], ["#cc79a7", "accent4"], ["#e69f00", "accent5"], ["#56b4e9", "accent6"]]);
const named = (name: string, more = "") => `<a:schemeClr val="${name}">${more}</a:schemeClr>`, lighter = (keep: number) => `<a:lumMod val="${keep * 1000}"/><a:lumOff val="${100_000 - keep * 1000}"/>`;
const written = (hex: string) => `<a:srgbClr val="${hex.slice(1).toUpperCase()}">`;
export type Paint = (hex: string, alpha?: number) => string;

/**
 * How a chart's colours are written: as those of the theme where they are, so they change with it. What is late or in
 * time (`judged`) keeps its own. `themed`: whether the file has Minera's theme, as its presentation has and its
 * document has not.
 */
export function chartPaint(colours: PictureColours | null, colorsUsed: readonly string[], themed: boolean): Paint {
  const used = colorsUsed.map((hex) => hex.toLowerCase()), judged = used.includes(EARLY), own = colours && recoloured(colours, judged), names = colours ? colours.named : themed ? OWN_NAMED : new Map<string, string>();
  return (source, alpha = 1) => {
    const hex = source.toLowerCase(), now = own?.get(hex) ?? hex, clear = alpha < 1 ? `<a:alpha val="${Math.round(alpha * 100_000)}"/>` : "";
    if (!judged && !colours && themed && hex === STEP) return named("accent1", lighter(60) + clear);
    if (!judged && !colours && themed && hex === "#e6c5b7") return named("accent1", lighter(25) + clear);
    const name = judged ? undefined : names.get(now);
    return name ? named(name, clear) : `${written(now)}${clear}</a:srgbClr>`;
  };
}
