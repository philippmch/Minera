// Round LM-C65: the report's pictures as standalone SVG text: drawn from the
// same layouts and figures as the views, with the colours written out, so a
// page, a printer and a Word document (as PNG, see pictureBytes) all show
// them without the app's style sheet.

import { bpmnSvg, PRINT_PALETTE, type BpmnDrawing, type StepFigure } from "./bpmn-picture";
import { cutName, oneLine } from "./display-label";
import { chartMarks, periodMark, type CrossChart } from "./cross-chart";
import { barPlaces, barTicks, type CrossBars } from "./cross-bars";
import { fewIn, tickText, type Figure } from "./cross-table";
import { placeMapLabels } from "./edge-labels";
import { drawnAsShapes, type MapDrawing } from "./office-map";
import { END, GATE, type FlowLayout } from "./flow-layout";
import { figureY, nameY, type GraphLayout } from "./layout";
import { reportChart, type ChartKind, type ChartSeries, type DurationWords, type ReportChart } from "./report-charts";
import { xmlEscape } from "./sheet-export";
import { timeWords } from "./compare";
import { targetHead, targetInLine } from "./case-target";
import type { GroupOverview } from "./group-overview";
import type { EndBoard } from "./how-they-end";
import { axisName, brokenLine, CHART_TIMES, endBars, endColor, otherTimes, periodChart, timeColor } from "./period-chart";
import type { FindingBars } from "./finding-bars";
import type { DurationBucket } from "./timing-overview";
import type { OcdfgLayout } from "./ocdfg-layout";
import { numberFormat } from "./types";
import { withUnits } from "./unit-words";
import { workLabel, workTicks, type WorkOverTime } from "./work-over-time";

export interface ReportPicture { svg: string; width: number; height: number; alt: string; /** Drawn on nothing, for a slide or page of another colour (round LM-C244). */ clear?: boolean; /** The same as charts that PowerPoint and Word draw themselves (round LM-C245); several stand below or beside each other. */ charts?: ReportChart[]; /** The same as boxes and arrows, for a slide (round LM-C246). */ map?: MapDrawing; }

export const REPORT_FONT = `"Familjen Grotesk", "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
const INK = "#201d18", SOFT = "#6b655b", COPPER = "#b04a1e", LINE = "#d9d4c8", PALE = "#fbf9f4", STEP = "#c98a63", EARLY = "#3f7d4f", GO_ON = "#e6c5b7";

const at = (value: number) => String(Math.round(value * 10) / 10);
const text = (x: number, y: number, words: string, extra = "") => `<text x="${at(x)}" y="${at(y)}"${extra ? ` ${extra}` : ""}>${xmlEscape(words)}</text>`;

function picture(width: number, height: number, alt: string, body: string, box = `0 0 ${at(width)} ${at(height)}`): ReportPicture {
  const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
  return { width: w, height: h, alt, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${w}" height="${h}" role="img" aria-label="${xmlEscape(alt)}" font-family="${REPORT_FONT.replace(/"/g, "'")}" fill="${INK}">${body}</svg>` };
}

/** The process map as laid out for the Process map view, with how often each path is taken. Round LM-C237: `boxes` say something else than how often, of `what` (phases). */
export function mapPicture(layout: GraphLayout, boxes?: readonly string[], what = "steps"): ReportPicture {
  const { fit } = layout, parts: string[] = [];
  const edges = [...layout.edges].sort((a, b) => a.count - b.count), figures = new Map(edges.map((edge) => [edge.key, numberFormat.format(edge.count)]));
  for (const edge of edges) parts.push(`<path d="${edge.path}" fill="none" stroke="${COPPER}" stroke-width="${at(edge.width)}" stroke-opacity="${at(edge.opacity)}"/><polygon points="${edge.headPoints}" fill="${COPPER}" fill-opacity="${at(Math.max(0.5, edge.opacity))}"/>`);
  for (const terminal of layout.terminals) parts.push(`<rect x="${at(terminal.x - terminal.w / 2)}" y="${at(terminal.y - terminal.h / 2)}" width="${at(terminal.w)}" height="${at(terminal.h)}" rx="${at(terminal.h / 2)}" fill="${INK}"/>`
    + text(terminal.x, terminal.y + 3.5, terminal.label === "START" ? "Start" : "End", `text-anchor="middle" font-size="10.5" fill="#fff"`));
  for (const node of layout.nodes) parts.push(`<rect x="${at(node.x - node.w / 2)}" y="${at(node.y - node.h / 2)}" width="${at(node.w)}" height="${at(node.h)}" rx="6" fill="${PALE}" stroke="${INK}" stroke-width="1"/>`
    + node.lines.map((line, index) => text(node.x, nameY(node, index), line, `text-anchor="middle" font-size="12" font-weight="600"`)).join("")
    + text(node.x, figureY(node), boxes?.[node.id] ?? numberFormat.format(node.count), `text-anchor="middle" font-size="10.5" fill="${SOFT}"`));
  // The figures last, with a pale edge so a path crossing one does not strike it through.
  const spots = layout.showLabels ? placeMapLabels(layout, layout.edges, (key) => figures.get(key) ?? null) : null;
  // Round LM-C244: a figure beside the outermost path, such as that of a step repeated at once, was cut off at the picture's edge.
  let right = fit.x + fit.w;
  const paths: MapDrawing["paths"] = edges.map(({ key, source, target, path, width, opacity, label }) => ({ source, target, path, width, opacity, figure: figures.get(key)!, at: spots && (spots.get(key) ?? label) }));
  if (spots) for (const edge of edges) {
    const { x, y } = spots.get(edge.key) ?? edge.label, words = numberFormat.format(edge.count);
    right = Math.max(right, x + words.length * 6.2 + 3);
    parts.push(text(x, y + 3.5, words, `font-size="10" fill="${INK}" stroke="#fff" stroke-width="3" paint-order="stroke"`));
  }
  const names = layout.nodes.map((node) => oneLine(node.name));
  const map: MapDrawing = { fit: { ...fit, w: right - fit.x }, ...(layout.across ? { across: true } : {}), paths, boxes: [
    ...layout.terminals.map(({ id, label, x, y, w, h }) => ({ id, name: label === "START" ? "Start" : "End", figure: null, end: true, x, y, w, h })),
    // A name longer than its box is cut as it is on the map.
    ...layout.nodes.map(({ id, name, lines, count, x, y, w, h }) => ({ id, name: lines[lines.length - 1].endsWith("…") ? lines.join(" ") : oneLine(name), figure: boxes?.[id] ?? numberFormat.format(count), end: false, x, y, w, h })),
  ] };
  return { ...(drawnAsShapes(map) ? { map } : {}), ...picture(right - fit.x, fit.h, `Process map with ${numberFormat.format(names.length)} ${what}: ${names.slice(0, 12).join(", ")}${names.length > 12 ? " and more" : ""}`, parts.join(""), `${at(fit.x)} ${at(fit.y)} ${at(right - fit.x)} ${at(fit.h)}`) };
}

/** Round QK: a discovered model as Process models draws it (flow-layout.ts). */
export function flowPicture(layout: FlowLayout): ReportPicture {
  const { fit, steps, gates, lines, labels, ends } = layout, parts = [`<defs><marker id="flow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${INK}"/></marker></defs>`];
  for (const { path, back, arrow } of lines) parts.push(`<path d="${path}" fill="none" stroke="${back ? COPPER : INK}" stroke-width="1"${back ? ` stroke-dasharray="4 3"` : ""}${arrow ? ` marker-end="url(#flow-head)"` : ""}/>`);
  for (const { x, y, glyph } of gates) parts.push(`<path d="M ${at(x)} ${at(y - GATE)} L ${at(x + GATE)} ${at(y)} L ${at(x)} ${at(y + GATE)} L ${at(x - GATE)} ${at(y)} Z" fill="#fff" stroke="${INK}"/>${glyph && text(x, y + 5, glyph, `text-anchor="middle" font-size="14" fill="${COPPER}"`)}`);
  for (const { x, y, kind } of ends) parts.push(kind === "start" ? `<circle cx="${at(x)}" cy="${at(y)}" r="${END}" fill="${COPPER}"/>` : `<circle cx="${at(x)}" cy="${at(y)}" r="${END - 1.5}" fill="#fff" stroke="${INK}" stroke-width="3"/>`);
  for (const step of steps) parts.push(`<rect x="${at(step.x - step.w / 2)}" y="${at(step.y - step.h / 2)}" width="${at(step.w)}" height="${at(step.h)}" rx="6" fill="${PALE}" stroke="${INK}"/>`
    + step.lines.map((line, place) => text(step.x, nameY(step, place) - 1, line, `text-anchor="middle" font-size="12" font-weight="600"`)).join("") + text(step.x, figureY(step) + 1, step.figure, `text-anchor="middle" font-size="10.5" fill="${SOFT}"`));
  for (const { x, y, text: words, before } of labels) parts.push(text(x, y + 3.5, words, `font-size="10.5" fill="${COPPER}"${before ? ` text-anchor="end"` : ""}`));
  const names = steps.map(({ name }) => name);
  return picture(fit.w, fit.h, `Diagram of the process with ${numberFormat.format(names.length)} ${names.length === 1 ? "step" : "steps"}: ${names.slice(0, 12).join(", ")}${names.length > 12 ? " and more" : ""}`, parts.join(""), `${at(fit.x)} ${at(fit.y)} ${at(fit.w)} ${at(fit.h)}`);
}

/** Round RI: a model as its author drew it, with how many cases do each step. */
export function drawnPicture(drawing: BpmnDrawing, figures: ReadonlyMap<string, StepFigure>, onLines?: ReadonlyMap<string, string>): ReportPicture {
  const { fit, steps, unit } = drawing, names = steps.map(({ name }) => name).filter(Boolean);
  const inside = bpmnSvg(drawing, figures, PRINT_PALETTE, "bpmn-", onLines), width = fit.w / unit, high = fit.h / unit;
  const alt = `The model as it was drawn, with ${numberFormat.format(names.length)} ${names.length === 1 ? "step" : "steps"}: ${names.slice(0, 12).join(", ")}${names.length > 12 ? " and more" : ""}`;
  const rows = drawnRows(drawing);
  if (rows.length < 2) return picture(width, high, alt, inside, `${at(fit.x)} ${at(fit.y)} ${at(fit.w)} ${at(fit.h)}`);
  // Side by side it would be a page wide and too small to read: cut between steps, and set in rows.
  const most = Math.max(...rows.map(({ w }) => w)) / unit, GAP = 26;
  return picture(most, rows.length * (high + GAP) - GAP, alt, `<defs><g id="bpmn-whole">${inside}</g></defs>${rows.map(({ x, w }, row) => `<svg x="0" y="${at(row * (high + GAP))}" width="${at(w / unit)}" height="${at(high)}" viewBox="${at(x)} ${at(fit.y)} ${at(w)} ${at(fit.h)}"><use href="#bpmn-whole"/></svg>`).join("")}`);
}
/** Where a drawing too wide for a page is cut, at a place no step or event stands. */
export function drawnRows({ fit, parts, unit }: Pick<BpmnDrawing, "fit" | "parts" | "unit">): { x: number; w: number }[] {
  const PAGE = 950 * unit, whole = [{ x: fit.x, w: fit.w }];
  let many = Math.min(5, Math.ceil(fit.w / PAGE - 0.15));
  // Nor may it get much higher than it is wide.
  while (many > 1 && many * fit.h > 1.4 * fit.w / many) many--;
  if (many < 2) return whole;
  const boxes = parts.flatMap((part) => part.of === "node" || part.of === "thing" ? [part.box] : []), clear = (x: number) => !boxes.some((box) => x > box.x - 14 * unit && x < box.x + box.w + 14 * unit), cuts: number[] = [];
  for (let row = 1; row < many; row++) {
    const wanted = fit.x + fit.w * row / many;
    let cut: number | null = null;
    for (let off = 0; off < 150 * unit && cut === null; off += 5 * unit) cut = clear(wanted - off) ? wanted - off : clear(wanted + off) ? wanted + off : null;
    if (cut === null) return whole;
    cuts.push(cut);
  }
  return [fit.x, ...cuts].map((x, row) => ({ x, w: (cuts[row] ?? fit.x + fit.w) - x }));
}

/** Round LM-C314: how the objects of an object-centric log move from step to step, the flows of one type in its colour, with the colours named above. */
export function objectFlowPicture({ nodes, edges, fit, showLabels }: Pick<OcdfgLayout, "nodes" | "edges" | "fit" | "showLabels">, colors: ReadonlyMap<string, string>): ReportPicture {
  const shown = [...colors].filter(([type]) => edges.some(({ objectTypes }) => objectTypes.length === 1 && objectTypes[0] === type)), colorOf = (types: readonly string[]) => types.length === 1 ? colors.get(types[0]) ?? COPPER : COPPER, LINE_H = 20, parts: string[] = [];
  // The names over the drawing, as many beside each other as it is wide.
  const width = Math.max(fit.w, 320), from = fit.x - (width - fit.w) / 2, places: { type: string; color: string; x: number; line: number }[] = [];
  let x = 0, line = 0;
  for (const [type, color] of shown) { const wide = type.length * 7 + 30; if (x && x + wide > width) { x = 0; line++; } places.push({ type, color, x, line }); x += wide; }
  const head = places.length ? (line + 1) * LINE_H + 6 : 0, top = fit.y - head;
  for (const place of places) parts.push(`<rect x="${at(from + place.x)}" y="${at(top + place.line * LINE_H + 3)}" width="10" height="10" rx="2" fill="${place.color}"/>${text(from + place.x + 15, top + place.line * LINE_H + 12, place.type, `font-size="12"`)}`);
  for (const { path, headPoints, width: thick, opacity, back, objectTypes } of [...edges].sort((a, b) => a.metric - b.metric)) parts.push(`<path d="${path}" fill="none" stroke="${colorOf(objectTypes)}" stroke-width="${at(thick)}" stroke-opacity="${at(Math.max(0.4, opacity))}"${back ? ` stroke-dasharray="5 3"` : ""}/><polygon points="${headPoints}" fill="${colorOf(objectTypes)}"/>`);
  if (showLabels) for (const { label, metricText } of edges) parts.push(text(label.x, label.y + 3.5, metricText, `text-anchor="middle" font-size="10" stroke="#fff" stroke-width="3" paint-order="stroke"`));
  for (const node of nodes) parts.push(`<rect x="${at(node.x - node.w / 2)}" y="${at(node.y - node.h / 2)}" width="${at(node.w)}" height="${at(node.h)}" rx="6" fill="${PALE}" stroke="${INK}"/>${text(node.x, node.y - 3, node.displayName, `text-anchor="middle" font-size="12" font-weight="600"`)}${text(node.x, node.y + 13, node.metricText, `text-anchor="middle" font-size="10.5" fill="${SOFT}"`)}`);
  const names = nodes.map(({ name }) => name);
  return picture(width, fit.h + head, `How the objects go through ${numberFormat.format(names.length)} steps: ${names.slice(0, 12).join(", ")}${names.length > 12 ? " and more" : ""}`, parts.join(""), `${at(from)} ${at(top)} ${at(width)} ${at(fit.h + head)}`);
}

/** Cases per band of duration, a bar each. */
export function bucketsPicture(buckets: readonly (Partial<DurationBucket> & { label: string; count: number; late?: boolean })[], alt = "Cases by duration", /** What the lighter and the darker part of the bars are. */ parts: readonly [string, string] = ["Cases that get to the end", "Cases that leave off on the way"]): ReportPicture | null {
  if (!buckets.length) return null;
  const width = 720, row = 24, left = 170, right = 70, most = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const body = buckets.map((bucket, i) => {
    const y = i * row, long = bucket.count ? Math.max(2, (bucket.count / most) * (width - left - right)) : 0;
    return text(left - 10, y + 16, bucket.label, `text-anchor="end" font-size="12" fill="${SOFT}"`)
      + `<rect x="${left}" y="${y + 5}" width="${at(long)}" height="${row - 9}" fill="${bucket.left !== undefined ? GO_ON : bucket.late === undefined ? STEP : bucket.late ? COPPER : EARLY}"/>`
      // Round LM-C166: those of a band that leave off on the way, darker and at its end, as in the table of how far cases get.
      + (bucket.left ? `<rect x="${at(left + long * (1 - bucket.left / bucket.count))}" y="${y + 5}" width="${at(long * bucket.left / bucket.count)}" height="${row - 9}" fill="${COPPER}"/>` : "")
      + text(left + long + 7, y + 16, numberFormat.format(bucket.count), `font-size="12"`);
  }).join("");
  const parted = buckets.some((bucket) => bucket.left !== undefined), colors = parted ? undefined : buckets.map((bucket) => bucket.late === undefined ? null : bucket.late ? COPPER : EARLY);
  const chart = reportChart({
    head: "Duration", names: buckets.map(({ label }) => label), kind: "count", lying: true, ...(parted ? { piled: "sum" } : { labels: true }),
    series: parted ? [{ name: parts[0], values: buckets.map(({ count, left: gone = 0 }) => count - gone), color: GO_ON, as: "bar" }, { name: parts[1], values: buckets.map(({ left: gone = 0 }) => gone), color: COPPER, as: "bar" }]
      : [{ name: "Cases", values: buckets.map(({ count }) => count), color: STEP, as: "bar", colors }],
  });
  return { ...picture(width, buckets.length * row + 2, alt, body), charts: [chart] };
}

/** One figure of Work over time per period: bars, or a filled line for the cases in progress. */
export function workPicture(work: WorkOverTime, of: "events" | "open", label: string,
  /** Round LM-C95: other figures for the periods (what their cases are worth), and how they are written. */
  own?: { values: ArrayLike<number>; words: (value: number) => string }): ReportPicture {
  const width = 720, height = 150, left = 52, right = 8, top = 10, floor = 122;
  const value = (i: number) => own ? own.values[i] || 0 : work.buckets[i][of], size = work.buckets.length, step = (width - left - right) / size;
  const most = Math.max(1, ...work.buckets.map((_, i) => value(i)));
  // Round LM-C96: more going out than coming in ends below nothing.
  const least = Math.min(0, ...work.buckets.map((_, i) => value(i)));
  const y = (n: number) => floor - ((n - least) / (most - least)) * (floor - top), zero = y(0), x = (i: number) => left + i * step, gap = step >= 6 ? 2 : step >= 3 ? 1 : 0;
  const parts = [`<line x1="${left}" x2="${width - right}" y1="${top}" y2="${top}" stroke="${LINE}"/>`];
  if (of === "events") {
    for (let i = 0; i < size; i++) if (value(i)) parts.push(`<rect x="${(x(i) + gap / 2).toFixed(2)}" y="${at(y(Math.max(0, value(i))))}" width="${Math.max(0.5, step - gap).toFixed(2)}" height="${at(Math.abs(zero - y(value(i))))}" fill="${STEP}"/>`);
  } else {
    const line = work.buckets.map((_, i) => `${(x(i) + step / 2).toFixed(1)},${at(y(value(i)))}`).join(" L");
    parts.push(`<path d="M${(x(0) + step / 2).toFixed(1)},${at(zero)} L${line} L${(x(size - 1) + step / 2).toFixed(1)},${at(zero)} Z" fill="${STEP}" fill-opacity="0.35"/><path d="M${line}" fill="none" stroke="${COPPER}" stroke-width="1.5"/>`);
  }
  parts.push(`<line x1="${left}" x2="${width - right}" y1="${at(zero)}" y2="${at(zero)}" stroke="${INK}"/>`,
    text(left - 7, top + 4, own ? own.words(most) : numberFormat.format(most), `text-anchor="end" font-size="11" fill="${SOFT}"`), ...(least === 0 || zero - top > 11 && floor - zero > 11 ? [text(left - 7, zero + 4, "0", `text-anchor="end" font-size="11" fill="${SOFT}"`)] : []),
    ...(least < 0 ? [text(left - 7, floor + 4, own ? own.words(least) : numberFormat.format(least), `text-anchor="end" font-size="11" fill="${SOFT}"`)] : []));
  // The first and last period, and round times between them where there is room (round LM-C100).
  const ends = size === 1 ? [0] : [0, size - 1], names = ends.map((i) => workLabel(work, work.buckets[i].start)), letter = 6.2;
  ends.forEach((_, k) => parts.push(text(k === 0 ? left : width - right, floor + 17, names[k], `font-size="11" fill="${SOFT}" text-anchor="${k === 0 ? "start" : "end"}"`)));
  for (const { index, label } of workTicks(work, 6)) {
    const middle = x(index) + step / 2, half = label.length * letter / 2 + 8;
    parts.push(`<line x1="${at(middle)}" x2="${at(middle)}" y1="${floor}" y2="${floor + 4}" stroke="${INK}"/>`);
    if (middle - half > left + names[0].length * letter && middle + half < width - right - names[names.length - 1].length * letter) parts.push(text(middle, floor + 17, label, `font-size="11" fill="${SOFT}" text-anchor="middle"`));
  }
  const chart = reportChart({ head: work.period.charAt(0).toUpperCase() + work.period.slice(1), names: work.buckets.map((bucket) => workLabel(work, bucket.start)), kind: own ? "amount" : "count", series: [{ name: label, values: work.buckets.map((_, i) => value(i)), color: STEP, as: of === "events" ? "bar" : "area" }] });
  return { ...picture(width, height, label, parts.join("")), charts: [chart] };
}

/** Round LM-C68: the average duration by when cases started, made up of its times, the typical one as a line; the share keeping a target below. */
export function periodsPicture(overview: GroupOverview, duration: DurationWords): ReportPicture | null {
  const { rows, times, names, targets } = overview;
  if (rows.length < 2) return null;
  const width = 720, box = { left: 78, right: 712, top: 10, floor: 170 };
  const { bars, top, marks } = periodChart(overview, box, 8), middle = (index: number) => bars[index].x + bars[index].width / 2;
  const tick = (y: number, words: string) => text(box.left - 7, y + 4, words, `text-anchor="end" font-size="11" fill="${SOFT}"`);
  const rule = (y: number, color: string) => `<line x1="${box.left}" x2="${box.right}" y1="${at(y)}" y2="${at(y)}" stroke="${color}"/>`;
  const labels = (y: number) => marks.map((index) => text(middle(index), y, axisName(rows[index].name.short, index), `text-anchor="middle" font-size="11" fill="${SOFT}"`)).join("");
  const parts = [rule(box.top, LINE), tick(box.top, duration(top)), tick(box.floor, "0")];
  bars.forEach((bar, index) => { for (const part of bar.parts) parts.push(`<rect x="${at(bar.x)}" y="${part.y.toFixed(2)}" width="${at(bar.width)}" height="${part.height.toFixed(2)}" fill="${timeColor(part.time)}"${rows[index].unfinished ? ` fill-opacity="0.4"` : ""}/>`); });
  if (overview.change) { const x = at(box.left + overview.change.row * (box.right - box.left) / rows.length); parts.push(`<line x1="${x}" x2="${x}" y1="0" y2="${box.floor}" stroke="${INK}" stroke-dasharray="5 4"/>`); }
  parts.push(`<path d="${brokenLine(bars.map((bar, index) => bar.median === null ? null : [middle(index), bar.median]))}" fill="none" stroke="${INK}" stroke-width="1.8"/>`,
    ...bars.flatMap((bar, index) => bar.median === null ? [] : [`<circle cx="${at(middle(index))}" cy="${at(bar.median)}" r="2.6" fill="${INK}"/>`]), rule(box.floor, INK), labels(box.floor + 16));
  let y = box.floor + 40;
  const key = (color: string, words: string) => { parts.push(`<rect x="${box.left}" y="${y - 9}" width="10" height="10" fill="${color}"/>`, text(box.left + 16, y, oneLine(words), `font-size="11.5"`)); y += 17; };
  const timesNamed = times.slice(0, CHART_TIMES).map((time) => { const words = timeWords(time, names); return words.charAt(0).toUpperCase() + words.slice(1); });
  timesNamed.forEach((words, index) => key(timeColor(index), words));
  if (times.length > CHART_TIMES) key(timeColor(CHART_TIMES), "Everything else");
  parts.push(`<line x1="${box.left}" x2="${box.left + 10}" y1="${y - 4}" y2="${y - 4}" stroke="${INK}" stroke-width="1.8"/>`, text(box.left + 16, y, "Typical duration (half finish within)", `font-size="11.5"`));
  targets.forEach((target, place) => {
    const head = y + 28, high = head + 14, floor = high + 60, share = (kept: number) => floor - kept * (floor - high);
    parts.push(text(box.left, head, oneLine(targetHead(target)), `font-size="12" font-weight="600"`), rule(high, LINE), tick(high, "100%"), tick(floor, "0%"), rule(floor, INK),
      `<path d="${brokenLine(bars.map((bar, index) => bar.kept[place] === null ? null : [middle(index), share(bar.kept[place]!)]))}" fill="none" stroke="${COPPER}" stroke-width="1.8"/>`,
      ...bars.flatMap((bar, index) => bar.kept[place] === null ? [] : [`<circle cx="${at(middle(index))}" cy="${at(share(bar.kept[place]!))}" r="3" fill="${COPPER}"${rows[index].unfinished ? ` fill-opacity="0.4"` : ""}/>`]), labels(floor + 16));
    y = floor + 16;
  });
  const over = { head: "Started in", names: rows.map((row) => row.name.short) }, pale = rows.map((row) => row.unfinished), whole = y + 8, first = box.floor + 40 + 17 * (Math.min(times.length, CHART_TIMES + 1) + 1);
  const charts = [reportChart({ ...over, kind: "time", piled: "sum", series: [
    ...timesNamed.map((name, index): ChartSeries => ({ name, values: rows.map((row) => row.cases ? row.perCase[index] : null), color: timeColor(index), as: "bar", pale })),
    ...(times.length > CHART_TIMES ? [{ name: "Everything else", values: rows.map((row) => row.cases ? otherTimes(row) : null), color: timeColor(CHART_TIMES), as: "bar" as const, pale }] : []),
    { name: "Typical duration (half finish within)", values: rows.map((row) => row.median), color: INK, as: "line" },
    // Round LM-C246: the dashed line at the period since which it changed; as high as the chart's highest figure.
    ...(overview.change && rows[overview.change.row] ? [{ name: `Since ${rows[overview.change.row].name.short}`, values: rows.map((_, index) => index === overview.change!.row ? Math.max(...rows.map((row) => Math.max(row.cases ? row.mean : 0, row.median ?? 0))) : null), color: INK, as: "line" as const, upright: true }] : []),
  ], ...(targets.length ? { place: { x: 0, y: 0, width: 1, height: first / whole } } : {}) }, duration.dayHours),
  ...targets.map((target, place) => reportChart({ ...over, title: targetHead(target), kind: "share", most: 1, series: [{ name: targetHead(target), values: bars.map((bar) => bar.kept[place]), color: COPPER, as: "line", pale }], place: { x: 0, y: (first + place * (whole - first) / targets.length) / whole, width: 1, height: (whole - first) / targets.length / whole } }))];
  return { charts, ...picture(width, y + 8, `Average duration by when cases started${targets.map((target) => `, and the share ${targetInLine(target)}`).join("")}`, parts.join("")) };
}

/** Round LM-C230: a table of one's own over time. */
export function crossPicture(chart: CrossChart, figure: Figure, title: string, duration: DurationWords, /** One of several: lower, and named. */ beside = false): ReportPicture {
  const width = 720, box = beside ? { left: 78, right: 712, top: 28, floor: 128 } : { left: 78, right: 712, top: 10, floor: 180 }, { bars, lines, ticks, zero, middle, named, gaps } = chartMarks(chart, box, 8, (cell) => fewIn(figure, cell)), { series, periods } = chart;
  const parts = ticks.map(({ value, y }) => `<line x1="${box.left}" x2="${box.right}" y1="${at(y)}" y2="${at(y)}" stroke="${LINE}"/>` + text(box.left - 7, y + 4, tickText(figure, value, duration), `text-anchor="end" font-size="11" fill="${SOFT}"`));
  if (beside) parts.push(text(box.left, 14, title, `font-size="12" font-weight="600"`));
  for (const { x, width: wide } of gaps) parts.push(`<rect x="${at(x)}" y="${box.top}" width="${at(wide)}" height="${box.floor - box.top}" fill="${LINE}" fill-opacity="0.45"/>`);
  for (const bar of bars) parts.push(`<rect x="${at(bar.x)}" y="${bar.y.toFixed(2)}" width="${at(bar.width)}" height="${Math.max(0.5, bar.height - (bar.height > 3 ? 0.8 : 0)).toFixed(2)}" fill="${series[bar.series].color}"${periods[bar.period].short ? ` fill-opacity="0.45"` : ""}/>`);
  for (const { series: own, path, dots } of lines) parts.push(`<path d="${path}" fill="none" stroke="${series[own].color}" stroke-width="2"/>`, ...dots.map((dot) => `<circle cx="${at(dot.x)}" cy="${at(dot.y)}" r="3" fill="${series[own].color}"${dot.few || periods[dot.period].short ? ` fill-opacity="0.45"` : ""}/>`));
  parts.push(`<line x1="${box.left}" x2="${box.right}" y1="${at(zero)}" y2="${at(zero)}" stroke="${INK}"/>`, ...named.map((period, index) => text(middle(period), box.floor + 16, periodMark(periods[period], index), `text-anchor="middle" font-size="11" fill="${SOFT}"`)));
  let y = box.floor + 38, x = box.left;
  if (series.length > 1) for (const { name, color } of series) {
    const words = cutName(oneLine(name), 60), wide = 16 + words.length * 6.3 + 18;
    if (x > box.left && x + wide > box.right) { x = box.left; y += 17; }
    parts.push(`<rect x="${at(x)}" y="${y - 9}" width="10" height="10" fill="${color}"/>`, text(x + 16, y, words, `font-size="11.5"`));
    x += wide;
  }
  const own = reportChart({
    ...(beside ? { title } : {}), head: "Period", names: periods.map(({ name, empty }) => empty ? "…" : name), kind: figure.kind, ...(chart.stacked ? { piled: "sum" } : {}), ...(figure.kind === "share" && chart.top > 0.8 ? { most: 1 } : {}),
    series: series.map(({ name, color, points }) => ({ name: series.length > 1 ? cutName(name, 60) : figure.label, values: points.map((cell) => cell && cell.value), color, as: chart.stacked ? "bar" : "line", pale: points.map((cell, period) => periods[period].short || cell !== null && !chart.stacked && fewIn(figure, cell)) })),
  }, duration.dayHours);
  return { ...picture(width, series.length > 1 ? y + 8 : box.floor + 24, `${title}, over time`, parts.join("")), charts: [own] };
}

/** Round LM-C231: a table of one's own as bars, or the dots of its columns, a row each. */
export function barsPicture({ rows, fields, series }: CrossBars, title: string, duration: DurationWords): ReportPicture {
  const width = 720, names = 170, step = 21, gap = 20, several = fields.length > 1, wide = (width - 8 - names - gap * (fields.length - 1)) / fields.length, parts: string[] = [];
  let head = 4, x = names;
  for (const { name, color } of series) {
    const words = cutName(oneLine(name), 50), long = 16 + words.length * 6.3 + 18;
    if (x > names && x + long > width) { x = names; head += 17; }
    parts.push(`<rect x="${at(x)}" y="${head}" width="10" height="10" fill="${color}"/>`, text(x + 16, head + 9, words, `font-size="11.5"`));
    x += long;
  }
  head += (series.length ? 20 : 0) + (several ? 18 : 0);
  const floor = head + rows.length * step, middle = (row: number) => head + row * step + step / 2;
  rows.forEach(({ name }, row) => { parts.push(text(names - 8, middle(row) + 4, cutName(oneLine(name), 26), `text-anchor="end" font-size="11.5"`)); });
  fields.forEach((field, place) => {
    const from = names + place * (wide + gap), of = barPlaces(field, from, from + wide, 6.4);
    if (several) parts.push(text(from, head - 6, cutName(oneLine(field.figure.label), Math.floor(wide / 5.9)), `font-size="11" fill="${SOFT}"`));
    else for (const value of barTicks(field)) parts.push(`<line x1="${at(of(value))}" x2="${at(of(value))}" y1="${head}" y2="${floor}" stroke="${LINE}"/>`, text(of(value), floor + 14, tickText(field.figure, value, duration), `text-anchor="middle" font-size="11" fill="${SOFT}"`));
    for (const { row, from: start, to, color, few } of field.marks) parts.push(field.dots ? `<circle cx="${at(of(to))}" cy="${at(middle(row))}" r="4.5" fill="${color}"${few ? ` fill-opacity="0.4"` : ""}/>`
      : `<rect x="${at(Math.min(of(start), of(to)))}" y="${at(middle(row) - 7)}" width="${at(Math.max(1, Math.abs(of(to) - of(start)) - (series.length ? 0.8 : 0)))}" height="14" fill="${color}"${few ? ` fill-opacity="0.4"` : ""}/>`);
    field.words.forEach((words, row) => { if (words) parts.push(text(of(Math.max(0, ...field.marks.filter((mark) => mark.row === row).map(({ to }) => to))) + 5, middle(row) + 4, words, `font-size="11" fill="${SOFT}"`)); });
    parts.push(`<line x1="${at(of(0))}" x2="${at(of(0))}" y1="${head}" y2="${floor}" stroke="${INK}"/>`);
  });
  const tall = floor + (several || !barTicks(fields[0]).length ? 4 : 20), own = barCharts({ rows, fields, series }, duration, names / width, wide / width, gap / width);
  return { ...picture(width, tall, title, parts.join("")), ...(own ? { charts: own } : {}) };
}

/** Dots of more rows and columns than these cannot be told apart as bars beside each other: they stay a picture. */
const MOST_BESIDE = 42;
function barCharts({ rows, fields, series }: Omit<CrossBars, "left">, duration: DurationWords, forNames: number, wide: number, gap: number): ReportChart[] | null {
  const names = rows.map(({ name }) => cutName(oneLine(name), 60));
  if (fields.some(({ dots }) => dots) && rows.length * series.length > MOST_BESIDE) return null;
  return fields.map((field, place): ReportChart => {
    const { figure, marks, dots, words } = field, piled = series.length > 0 && !dots, columns = [...new Set(marks.map(({ column }) => column))].sort((a, b) => (a < 0 ? 1 : 0) - (b < 0 ? 1 : 0) || a - b);
    const of = (column: number, row: number) => marks.find((mark) => mark.column === column && mark.row === row), named = (color: string) => series.find((own) => own.color === color)?.name ?? figure.label;
    return reportChart({
      head: "Group", names, kind: figure.kind, lying: true, ...(piled ? { piled: "sum" } : { labels: dots || words.some(Boolean) }), ...(figure.kind === "share" && field.top > 0.8 ? { most: 1 } : {}),
      series: columns.map((column) => { const own = rows.map((_, row) => of(column, row)), color = own.find(Boolean)!.color; return { name: named(color), values: own.map((mark) => mark ? mark.to - (dots ? 0 : mark.from) : null), color, as: "bar", pale: own.map((mark) => Boolean(mark?.few)) }; }),
      ...(fields.length > 1 ? { title: figure.label, forNames: place ? 0 : forNames / (forNames + wide), place: place ? { x: forNames + place * (wide + gap), y: 0, width: wide, height: 1 } : { x: 0, y: 0, width: forNames + wide, height: 1 } } : {}),
    }, duration.dayHours);
  });
}

/** Round LM-C123: how the cases started in each period ended, a full bar a period. */
export function endsPicture(board: EndBoard): ReportPicture | null {
  const { periods, ends } = board;
  if (periods.length < 2) return null;
  const width = 720, box = { left: 78, right: 712, top: 10, floor: 170 }, { bars, marks } = endBars(board, box, 8), parts: string[] = [];
  for (const [y, words] of [[box.top, "100%"], [box.floor, "0%"]] as const) parts.push(`<line x1="${box.left}" x2="${box.right}" y1="${y}" y2="${y}" stroke="${LINE}"/>`, text(box.left - 7, y + 4, words, `text-anchor="end" font-size="11" fill="${SOFT}"`));
  bars.forEach((bar, index) => { for (const part of bar.parts) parts.push(`<rect x="${at(bar.x)}" y="${part.y.toFixed(2)}" width="${at(bar.width)}" height="${part.height.toFixed(2)}" fill="${endColor(ends, part.end)}"${periods[index].unfinished ? ` fill-opacity="0.4"` : ""}/>`); });
  for (const index of marks) parts.push(text(bars[index].x + bars[index].width / 2, box.floor + 16, axisName(periods[index].name, index), `text-anchor="middle" font-size="11" fill="${SOFT}"`));
  let y = box.floor + 40;
  ends.forEach(({ name }, end) => { parts.push(`<rect x="${box.left}" y="${y - 9}" width="10" height="10" fill="${endColor(ends, end)}"/>`, text(box.left + 16, y, oneLine(name), `font-size="11.5"`)); y += 17; });
  const pale = periods.map((period) => Boolean(period.unfinished));
  const chart = reportChart({ head: "Started in", names: periods.map(({ name }) => name), kind: "count", piled: "share", series: ends.map(({ name }, end) => ({ name, values: periods.map(({ cases }) => cases[end] ?? 0), color: endColor(ends, end), as: "bar", pale })) });
  return { ...picture(width, y - 4, "How the cases ended, by when they started", parts.join("")), charts: [chart] };
}

/** Round LM-C103: a finding's figure for each period, those since the change in colour, as Timing draws them. */
export function changePicture(values: readonly { name: string; value: number; words: string; counted: boolean }[], since: number | ((at: number) => boolean), label: string, /** What the figures are; times need the words they are told in. */ kind: ChartKind | DurationWords = "number"): ReportPicture {
  const later = (at: number) => typeof since === "number" ? at >= since : since(at);
  const width = 720, left = 10, right = 712, top = 18, floor = 96, step = (right - left) / values.length, wide = Math.min(46, step * 0.8), most = Math.max(...values.map(({ value }) => value || 0)) || 1;
  // Names and figures where there is room for them: every period, or every second or third.
  const each = Math.ceil(58 / step), figures = Math.ceil(44 / step);
  const body = values.map(({ name, value, words, counted }, at) => {
    const middle = left + (at + 0.5) * step, height = Math.max(1, ((floor - top) * (value || 0)) / most);
    return `<rect x="${(middle - wide / 2).toFixed(1)}" y="${(floor - height).toFixed(1)}" width="${wide.toFixed(1)}" height="${height.toFixed(1)}" fill="${later(at) ? COPPER : STEP}"${counted ? "" : ` fill-opacity="0.4"`}/>`
      + (at % figures === 0 ? text(middle, floor - height - 5, words, `text-anchor="middle" font-size="11"`) : "") + (at % each === 0 ? text(middle, floor + 15, name, `text-anchor="middle" font-size="11" fill="${SOFT}"`) : "");
  }).join("");
  const chart = reportChart({
    head: "Period", names: values.map(({ name }) => name), kind: typeof kind === "string" ? kind : "time", labels: true,
    series: [{ name: label, values: values.map(({ value, words }) => words === "–" ? null : value), color: STEP, as: "bar", colors: values.map((_, at) => later(at) ? COPPER : null), pale: values.map(({ counted }) => !counted) }],
  }, typeof kind === "string" ? undefined : kind.dayHours);
  return { ...picture(width, floor + 22, label, `${body}<line x1="${left}" x2="${right}" y1="${floor}" y2="${floor}" stroke="${INK}"/>`), charts: [chart] };
}

/** Round LM-C353: what a finding sets side by side, a bar each: those it is about in colour. */
export function findingPicture({ kind, bars }: FindingBars, dayHours?: number): ReportPicture {
  const width = 720, row = 34, left = 260, right = 90, most = Math.max(...bars.map(({ value }) => value)) || 1;
  const names = bars.map(({ name }) => withUnits(name));
  const body = bars.map(({ value, words, own }, i) => {
    const y = i * row, long = Math.max(1, (value / most) * (width - left - right)), lines = wrapped(names[i], 42);
    return lines.map((line, at) => text(left - 10, y + 21 + (at - (lines.length - 1) / 2) * 13, line, `text-anchor="end" font-size="12" fill="${SOFT}"`)).join("")
      + `<rect x="${left}" y="${y + 6}" width="${at(long)}" height="${row - 12}" fill="${own ? COPPER : STEP}"/>` + text(left + long + 7, y + 21, words, `font-size="12"`);
  }).join("");
  const chart = reportChart({ head: "Cases", names, kind, lying: true, labels: true, series: [{ name: kind === "share" ? "Share" : kind === "time" ? "Time" : "Typically", values: bars.map(({ value }) => value), color: STEP, as: "bar", colors: bars.map(({ own }) => own ? COPPER : null), said: bars.map(({ words }) => withUnits(words)) }] }, dayHours);
  return { ...picture(width, bars.length * row + 2, bars.map(({ name, words }) => `${name}: ${words}`).join("; "), body), charts: [chart] };
}

/** A name in at most two lines of so many letters. */
function wrapped(name: string, letters: number): string[] {
  if (name.length <= letters) return [name];
  const cut = name.lastIndexOf(" ", letters), first = name.slice(0, cut > 0 ? cut : letters), rest = name.slice(first.length).trim();
  return [first, rest.length > letters ? `${rest.slice(0, letters - 1)}…` : rest];
}

/** The picture as PNG bytes, drawn by the browser at twice its size (less for a very large map). */
export async function pictureBytes(source: ReportPicture): Promise<Uint8Array<ArrayBuffer>> {
  const url = URL.createObjectURL(new Blob([source.svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("the browser could not draw one of the pictures"));
      image.src = url;
    });
    const scale = Math.min(2, 6000 / source.width, 6000 / source.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale)); canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("the browser could not draw one of the pictures");
    if (!source.clear) { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the browser could not draw one of the pictures");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
