// Round LM-C122: what the rows of a workbook look like.
//
// People cross out what was cancelled, colour what is urgent, and save a
// sheet with its filter still on. All of that was lost: the crossed-out steps
// counted like any other, a sheet filtered to one region opened with all of
// them, and nobody was told. How a row looks is kept here from the cells'
// styles, and becomes columns behind the table's own: "Struck through",
// "Hidden in the workbook" and "Row colour". Whether crossed out means done
// or cancelled only its owner knows, so the rows are read like the others and
// the Event log offers to leave them out.
import { csvRecords, csvHeaderNames } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { cellAt } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** How a cell's style looks: crossed out, and the name of its fill. */
export interface CellLook { struck: boolean; fill: string | null }
export interface RowLook { struck?: true; hidden?: true; fill?: string }

const looks = new WeakMap<readonly string[], RowLook>();
export const rowLook = (row: readonly string[]): RowLook | undefined => looks.get(row);
export function keepRowLook(row: readonly string[], look: RowLook): void { looks.set(row, look); }
/** `made` of `row`, looking like it. */
export function likeRow<T extends readonly string[]>(row: readonly string[], made: T): T {
  const look = looks.get(row);
  if (look) looks.set(made, look);
  return made;
}

/** How a row looks: as at least half of its cells with a text do. */
export class LookTally {
  private hidden = false;
  private texts = 0;
  private struck = 0;
  private readonly fills = new Map<string, number>();
  begin(hidden: boolean): void { this.hidden = hidden; this.texts = this.struck = 0; this.fills.clear(); }
  cell(look: CellLook | null | undefined): void {
    this.texts++;
    if (look?.struck) this.struck++;
    if (look?.fill) this.fills.set(look.fill, (this.fills.get(look.fill) ?? 0) + 1);
  }
  keep(row: readonly string[]): void {
    const half = this.texts / 2, struck = this.struck > 0 && this.struck >= half;
    let fill: string | undefined;
    for (const [name, cells] of this.fills) if (cells >= half && cells > (fill ? this.fills.get(fill)! : 0)) fill = name;
    if (struck || fill || this.hidden) keepRowLook(row, { ...(struck ? { struck } : {}), ...(this.hidden ? { hidden: true } : {}), ...(fill ? { fill } : {}) });
  }
}

/** Red, green and blue (0 to 1) as hue (degrees), saturation and lightness. */
function hueOf(red: number, green: number, blue: number): [number, number, number] {
  const high = Math.max(red, green, blue), low = Math.min(red, green, blue), light = (high + low) / 2, span = high - low;
  if (span < 1e-6) return [0, 0, light];
  const hue = high === red ? ((green - blue) / span + 6) % 6 : high === green ? (blue - red) / span + 2 : (red - green) / span + 4;
  return [hue * 60, span / (1 - Math.abs(2 * light - 1)), light];
}
/** The colours of the rainbow by where each ends (degrees). Excel's "Orange" is 45, its yellow "Neutral" 48. */
const HUES: readonly [number, string][] = [[14, "red"], [47, "orange"], [68, "yellow"], [165, "green"], [195, "turquoise"], [255, "blue"], [290, "purple"], [340, "pink"], [360, "red"]];
/** A colour in a word, or null for white. `rgb` "FFC7CE" or "FFFFC7CE"; `tint` as Excel lightens (above 0) or darkens a theme's colour. */
export function colourName(rgb: string, tint = 0): string | null {
  const code = rgb.slice(-6), [red, green, blue] = [0, 2, 4].map((at) => parseInt(code.slice(at, at + 2), 16) / 255);
  if (code.length < 6 || Number.isNaN(red + green + blue)) return null;
  const [hue, own, light] = hueOf(red, green, blue), shown = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint;
  if (shown > 0.985) return null;
  if (own < 0.12) return shown > 0.97 ? null : shown < 0.15 ? "black" : "grey";
  if (shown < 0.08) return "black";
  return HUES.find(([until]) => hue < until)![1];
}

/** Excel's own numbered colours, 8 to 63 (0 to 7 repeat the first eight). */
export const INDEXED = ("000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF800000008000000080808000800080008080C0C0C08080809999FF993366FFFFCCCCFFFF660066FF80800066CCCCCCFF000080FF00FFFFFF0000FFFF800080800000008080"
  + "0000FF00CCFFCCFFFFCCFFCCFFFF9999CCFFFF99CCCC99FFFFCC993366FF33CCCC99CC00FFCC00FF9900FF6600666699969696003366339966003300333300993300993366333399333333").match(/.{6}/g)!;
/** Office's colours of a workbook without a theme of its own: light 1, dark 1, light 2, dark 2 and the six accents. */
const OFFICE = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"];

/** The colours a theme names, in the order cells point to them. */
export function themeColours(theme: string): string[] {
  const scheme = /<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/.exec(theme)?.[0] ?? "";
  const of = (name: string) => new RegExp(`<a:${name}>\\s*<a:(?:srgbClr val|sysClr [^>]*lastClr)="([0-9A-Fa-f]{6})"`).exec(scheme)?.[1];
  return ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((name, at) => of(name) ?? OFFICE[at]);
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const elements = (xml: string, list: string, item: string) => {
  const inside = new RegExp(`<${list}\\b[^>]*>([\\s\\S]*?)</${list}>`).exec(xml)?.[1] ?? "";
  return [...inside.matchAll(new RegExp(`<${item}\\b[^>]*?/>|<${item}\\b[^>]*>([\\s\\S]*?)</${item}>`, "g"))];
};

/** How each cell style (by index) looks; null when none is crossed out or filled. */
export function cellLooks(styles: string, theme: string): (CellLook | null)[] | null {
  const struck = elements(styles, "fonts", "font").map((font) => { const mark = /<strike\b[^>]*>/.exec(font[1] ?? "")?.[0]; return mark !== undefined && !/val="(0|false)"/.test(mark); });
  let palette: string[] | null = null;
  const fills = elements(styles, "fills", "fill").map((fill) => {
    const pattern = /<patternFill\b[^>]*patternType="([^"]+)"/.exec(fill[1] ?? "")?.[1], colour = /<fgColor\b[^>]*>/.exec(fill[1] ?? "")?.[0];
    if (!pattern || pattern === "none" || pattern === "gray125" || !colour) return null;
    const rgb = attribute(colour, "rgb"), index = attribute(colour, "indexed"), own = attribute(colour, "theme"), tint = Number(attribute(colour, "tint") ?? 0) || 0;
    const code = rgb ?? (own !== undefined ? (palette ??= themeColours(theme))[Number(own)] : index !== undefined ? INDEXED[Number(index) < 8 ? Number(index) : Number(index) - 8] : undefined);
    return code ? colourName(code, tint) : null;
  });
  const cells = elements(styles, "cellXfs", "xf").map(([tag]): CellLook | null => {
    const head = tag.slice(0, tag.indexOf(">") + 1), look = { struck: struck[Number(attribute(head, "fontId") ?? 0)] ?? false, fill: fills[Number(attribute(head, "fillId") ?? 0)] ?? null };
    return look.struck || look.fill ? look : null;
  });
  return cells.some((look) => look !== null) ? cells : null;
}

/** The names of the columns made of how rows look, and what a crossed-out or hidden row says there. */
export const STRUCK = "Struck through", HIDDEN = "Hidden in the workbook", COLOUR = "Row colour", YES = "yes";
/** Colours that still mean something; a sheet with more is painted by its numbers. */
const COLOURS = 8;

/** Whether the colour only tells the lines, or one case's lines from the next one's: it changes on every row, or wherever some column does. */
function banded(fills: readonly (string | undefined)[], rows: readonly (readonly string[])[]): boolean {
  const turns: number[] = [];
  for (let at = 1; at < fills.length; at++) if (fills[at] !== fills[at - 1]) turns.push(at);
  if (new Set(fills).size !== 2 || turns.length < 4) return false;
  if (turns.length >= (fills.length - 1) * 0.9) return true;
  const turned = new Set(turns), width = Math.min(12, rows.reduce((most, row) => Math.max(most, row.length), 0));
  for (let column = 0; column < width; column++) {
    let changes = 0, both = 0;
    for (let at = 1; at < rows.length; at++) if ((rows[at][column] ?? "") !== (rows[at - 1][column] ?? "")) { changes++; if (turned.has(at)) both++; }
    if (both >= turns.length * 0.95 && both >= changes * 0.95) return true;
  }
  return false;
}

export interface LookColumns { names: string[]; values: string[][] }
/** The columns that say how the rows below a table's `header` look, a value for each row; null when they all look alike. */
export function lookColumns(header: readonly string[], rows: readonly (readonly string[])[]): LookColumns | null {
  const own = rows.map((row) => looks.get(row)), made: LookColumns = { names: [], values: [] }, taken = new Set(header.map((name) => name.trim().toLowerCase()));
  const add = (name: string, values: string[]) => { made.names.push(taken.has(name.toLowerCase()) ? `${name} (workbook)` : name); made.values.push(values); };
  for (const [name, is] of [[STRUCK, (look?: RowLook) => look?.struck], [HIDDEN, (look?: RowLook) => look?.hidden]] as const) {
    const marked = own.reduce((sum, look) => sum + (is(look) ? 1 : 0), 0);
    if (marked && marked < rows.length) add(name, own.map((look) => is(look) ? YES : ""));
  }
  const fills = own.map((look) => look?.fill), kinds = new Set(fills);
  if (kinds.size > 1 && kinds.size <= COLOURS + 1 && fills.filter(Boolean).length > 1 && !banded(fills, rows)) add(COLOUR, fills.map((fill) => fill ?? ""));
  return made.names.length ? made : null;
}

/** Rows of the log crossed out or hidden in the workbook, and all its rows. */
export interface LookCounts { struck: number; hidden: number; events: number }
export function* lookCountSlices(traces: readonly Trace[]): Slices<LookCounts> {
  const found = { struck: 0, hidden: 0, events: 0 };
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const { attributes, events } = traces[index], says = (name: string) => attributes?.[name] === YES ? events.length : events.reduce((sum, event) => sum + (cellAt(event, name) === YES ? 1 : 0), 0);
      found.events += events.length;
      found.struck += says(STRUCK);
      found.hidden += says(HIDDEN);
    }
  });
  return found;
}

/** The table without the rows that say "yes" in `column`; `apart` is the file as picked, to go back to. */
export async function fileWithoutLook(file: File, delimiter: string, column: typeof STRUCK | typeof HIDDEN, apart: File): Promise<File> {
  let left = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY), at = csvHeaderNames(header, delimiter).indexOf(column), lines = [header];
    for (const row of rows) if (at >= 0 && csvHeaderNames(row, delimiter)[at] === YES) left++; else lines.push(row);
    return lines.join("\n") + "\n";
  });
  const one = left === 1;
  keepStepsTogether(written, { apart, text: `${left.toLocaleString("en-US")} ${one ? "row" : "rows"} ${column === STRUCK ? "struck through" : "hidden"} in the workbook ${one ? "is" : "are"} left out.` });
  return written;
}
