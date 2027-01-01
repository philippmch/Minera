import { longDuration } from "../timing-overview";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { type MineraExport, type Trace, numberFormat } from "../types";
import { rasterDotSlices } from "../dotted-raster";
import { inSlices, SlicesStopped, type Slices } from "../slices";
import { useSlicedKept } from "./useSliced";
import { buildDottedChartSlices, dotsOf, dottedColorColumns, dottedKeys, DOTTED_NONE, type DottedChart, type DottedColorBy, type DottedOrder } from "../dotted-chart";
import type { AttributeValueRow, BreakdownFilterRequest } from "../attribute-breakdown";
import { formatDuration } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { FarDatesLine, useNearDates } from "./FarDatesNote";
import { TraceLoadNote } from "./TraceLoadNote";
import { clockDay, clockInputValue, clockText, dataClock, eventInstants, wallInputWithOffset, withCaption } from "../log-clock";
import type { TimeFilterMode } from "../api";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";
import { type ChartCaseRequest, useOpenCase } from "./CaseLink";

const WIDTH = 880;
const ROW_STEP = 3; // vertical pixels per case at the natural size
const MIN_PLOT_HEIGHT = 140;
const MAX_PLOT_HEIGHT = 560;
const PAD = 10;

// Round LM-C3: the eight most frequent steps get a fixed colour-blind-safe
// set (the object-type colours) and every other step one grey, "Other
// steps". Golden-angle hues gave 27 activities several near-identical greens
// and reds, so no colour named one step. A legend entry picked by click
// shows that step alone in colour.
export const DOTTED_COLORED_STEPS = OBJECT_TYPE_COLORS.length;
const OTHER_COLOR = "#9a9a9a";
const MUTED_COLOR = "#d0d0d0";
/** Legend key of the "Other steps" entry. */
export const OTHER_STEPS = -1;

export interface DottedPalette {
  /** Activity id -> colour, for the most frequent steps. */
  colors: Map<number, string>;
  /** Steps in the legend, most events first: [activity id, events]. */
  legend: [number, number][];
  /** Events of the grey steps and how many steps they are. */
  other: { events: number; steps: number };
}

/**
 * Colours by event count: the most frequent steps first, ties by first appearance. Round LM-C48: `keys` colours by
 * something else (a resource, an attribute's value), one key per plotted event.
 */
export function dottedPalette(chart: DottedChart, keys?: ArrayLike<number>): DottedPalette {
  const counts = new Map<number, number>(), { count, activities } = dotsOf(chart), own = keys ?? activities;
  for (let i = 0; i < count; i++) counts.set(own[i], (counts.get(own[i]) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const legend = ranked.slice(0, DOTTED_COLORED_STEPS);
  const colors = new Map(legend.map(([id], i) => [id, OBJECT_TYPE_COLORS[i]] as [number, string]));
  const rest = ranked.slice(DOTTED_COLORED_STEPS);
  return { colors, legend, other: { events: rest.reduce((sum, [, n]) => sum + n, 0), steps: rest.length } };
}

/** A dot's colour; with a focused step (or OTHER_STEPS) everything else is muted. */
export function dotColor(palette: DottedPalette, activity: number, focus: number | null): string {
  const own = palette.colors.get(activity);
  if (focus === null) return own ?? OTHER_COLOR;
  const focused = focus === OTHER_STEPS ? own === undefined : focus === activity;
  return focused ? own ?? "#D55E00" : MUTED_COLOR;
}

/**
 * Above this many events the chart is drawn into one raster image instead of
 * one SVG circle per event: hundreds of thousands of circles freeze the page
 * for seconds and hold as many DOM nodes, while the plot is only a few hundred
 * pixels tall.
 */
export const DOTTED_SVG_LIMIT = 20_000;
const DOT_RADIUS = 1.5;
const DOT_OPACITY = 0.78;

/** The plot's height and the mapping of an event to its dot's centre; Round LM-C48: `relative` places it by the time since its case started. */
function dottedGeometry(chart: DottedChart, relative = false) {
  const span = Math.max(1, relative ? chart.maxOffset ?? 0 : chart.maxTime - chart.minTime);
  const plotW = WIDTH - 2 * PAD;
  const plotH = Math.min(
    MAX_PLOT_HEIGHT,
    Math.max(MIN_PLOT_HEIGHT, chart.rowCount * ROW_STEP),
  );
  const height = plotH + 2 * PAD;
  const x = (time: number) => PAD + ((time - (relative ? 0 : chart.minTime)) / span) * plotW;
  const y = (row: number) =>
    PAD + (chart.rowCount <= 1 ? plotH / 2 : (row / (chart.rowCount - 1)) * plotH);
  const at = (event: { time: number; offset?: number }) => x(relative ? event.offset ?? 0 : event.time);
  /** The centre of dot `i` across the chart. */
  const { times, offsets } = dotsOf(chart), across = relative ? (i: number) => x(offsets[i]) : (i: number) => x(times[i]);
  return { height, x, y, at, across, plotH };
}

/** A large chart's dots by colour, in the order they are drawn: muted ones first, so the focused step draws on top. */
export function dottedLayers(chart: DottedChart, palette: DottedPalette, focus: number | null, keys: Int32Array | null, relative: boolean, scale: number): { color: string; centres: Float64Array }[] {
  const { across, y } = dottedGeometry(chart, relative), { count, rows, activities } = dotsOf(chart), own = keys ?? activities;
  const layers: { color: string; dots: number; centres: Float64Array }[] = [], ofKey = new Map<number, number>(), layerOf = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    let layer = ofKey.get(own[i]);
    if (layer === undefined) {
      const color = dotColor(palette, own[i], focus);
      layer = layers.findIndex((known) => known.color === color);
      if (layer < 0) layer = layers.push({ color, dots: 0, centres: new Float64Array(0) }) - 1;
      ofKey.set(own[i], layer);
    }
    layerOf[i] = layer;
    layers[layer].dots++;
  }
  for (const layer of layers) { layer.centres = new Float64Array(layer.dots * 2); layer.dots = 0; }
  for (let i = 0; i < count; i++) {
    const layer = layers[layerOf[i]], at = 2 * layer.dots++;
    layer.centres[at] = across(i) * scale;
    layer.centres[at + 1] = y(rows[i]) * scale;
  }
  return layers.sort((a, b) => Number(b.color === MUTED_COLOR) - Number(a.color === MUTED_COLOR) || Number(b.color === OTHER_COLOR) - Number(a.color === OTHER_COLOR));
}

/** Round MM: the pixels of a large chart, worked out in slices. */
function* dottedPixelSlices(chart: DottedChart, palette: DottedPalette, focus: number | null, keys: Int32Array | null, relative: boolean, width: number, height: number, scale: number): Slices<Uint8ClampedArray<ArrayBuffer>> {
  const layers = dottedLayers(chart, palette, focus, keys, relative, scale);
  yield;
  return yield* rasterDotSlices(width, height, layers, DOT_RADIUS * scale, DOT_OPACITY);
}

/**
 * The dots of a large chart, drawn into the chart's own canvas: undefined
 * while they are drawn, true once drawn, null when this browser could not
 * draw them. Round MF: the canvas sits in the chart itself instead of being
 * encoded as a PNG for an <image> (toDataURL held the page for 2 s on BPIC
 * 2017's applications, on every change of colour or focus).
 */
function useDottedRaster(canvasRef: { readonly current: HTMLCanvasElement | null }, chart: DottedChart | null, palette: DottedPalette | null, focus: number | null, keys: Int32Array | null = null, relative = false): boolean | null | undefined {
  const [drawn, setDrawn] = useState<{ chart: DottedChart; palette: DottedPalette; focus: number | null; relative: boolean; ok: boolean } | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!chart || !palette || !canvas) return;
    const scale = 2, width = WIDTH * scale, height = Math.ceil(dottedGeometry(chart, relative).height * scale);
    const context = canvas.getContext("2d");
    if (!context) { setDrawn({ chart, palette, focus, relative, ok: false }); return; }
    // The canvas keeps the last picture until the next one is ready (a new size clears it).
    const show = (draw: () => void) => {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      draw();
      setDrawn({ chart, palette, focus, relative, ok: true });
    };
    // Round MG: the dots' pixels are worked out here and put on the canvas
    // at once (dotted-raster.ts): one path of hundreds of thousands of
    // circles took the browser 2.3 s to draw on BPIC 2017's applications.
    if (typeof ImageData !== "undefined") {
      // Round MM: a few milliseconds at a time, so a click in the legend answers while the dots are laid.
      const stop = new AbortController();
      inSlices(dottedPixelSlices(chart, palette, focus, keys, relative, width, height, scale), stop.signal).then(
        (pixels) => { if (!stop.signal.aborted) show(() => context.putImageData(new ImageData(pixels, width, height), 0, 0)); },
        (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; });
      return () => stop.abort();
    }
    show(() => {
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, WIDTH, height);
      context.globalAlpha = DOT_OPACITY;
      // One path per colour: hundreds of thousands of separate fills are slow.
      for (const { color, centres } of dottedLayers(chart, palette, focus, keys, relative, 1)) {
        context.fillStyle = color;
        context.beginPath();
        for (let i = 0; i < centres.length; i += 2) {
          context.moveTo(centres[i] + DOT_RADIUS, centres[i + 1]);
          context.arc(centres[i], centres[i + 1], DOT_RADIUS, 0, 2 * Math.PI);
        }
        context.fill();
      }
    });
  }, [canvasRef, chart, palette, focus, keys, relative]);
  return chart && drawn?.chart === chart && drawn.palette === palette && drawn.focus === focus && drawn.relative === relative ? drawn.ok || null : undefined;
}

/**
 * Round LM-C6: the instant at a share (0..1) of the chart's width, so a drag
 * across the dots reads as a time frame.
 */
export function dottedTimeAt(chart: Pick<DottedChart, "minTime" | "maxTime">, share: number): number {
  const clamped = Math.min(1, Math.max(0, share));
  return chart.minTime + clamped * (chart.maxTime - chart.minTime);
}

/**
 * Round LM-C6: what a dragged time frame holds: its events, the cases with an
 * event in it and the cases wholly inside it (first and last event in it).
 */
export function dottedRangeCounts(chart: Pick<DottedChart, "dots" | "rowCount">, from: number, to: number): { events: number; touching: number; inside: number; started: number } {
  const low = Math.min(from, to), high = Math.max(from, to);
  const first = new Array<number>(chart.rowCount).fill(Infinity), last = new Array<number>(chart.rowCount).fill(-Infinity);
  const hit = new Uint8Array(chart.rowCount);
  let events = 0;
  const { count, rows, times } = dotsOf(chart);
  for (let i = 0; i < count; i++) {
    const row = rows[i], time = times[i];
    if (time < first[row]) first[row] = time;
    if (time > last[row]) last[row] = time;
    if (time >= low && time <= high) { events++; hit[row] = 1; }
  }
  let touching = 0, inside = 0, started = 0;
  for (let row = 0; row < chart.rowCount; row++) {
    if (!hit[row]) continue;
    touching++;
    if (first[row] >= low && last[row] <= high) inside++;
    // Round LM-C56: the cases that came in during it (their first event in it), however long they ran.
    if (first[row] >= low) started++;
  }
  return { events, touching, inside, started };
}

/** Up to this many events the chart is laid out while the view opens (some 30 ms). */
const LAID_OUT_AT_ONCE = 100_000;
/** Before a big log's chart is laid out. */
const NO_CHART: DottedChart = { events: [], minTime: 0, maxTime: 0, rowCount: 0 };

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;

interface DottedChartViewProps {
  data: MineraExport;
  /**
   * Round LM-C6: filter the log to a time frame dragged across the chart, as
   * the Filters panel's time frame (From/To on the log's clock) and what it keeps.
   */
  onKeep?: (from: string, to: string, mode: TimeFilterMode) => void;
  /** Round LM-C48: keep or leave out the cases of a picked legend entry: a step or an attribute's value. */
  onFilter?: (request: BreakdownFilterRequest) => void;
  /** Round LM-C48: keep or leave out the cases a resource worked on (the Resources view's Keep). */
  onKeepResource?: (name: string, keep: boolean) => void;
  busy?: boolean;
  /** Round LM-C50: a case marked from the Event log: its row and dots drawn over the others, scrolled to. */
  marked?: ChartCaseRequest | null;
  /** Round LM-C50: the mark let go. */
  onClearMark?: () => void;
}

/** Round LM-C48: a colouring's id for the picker. */
const colorId = (by: DottedColorBy) => by.kind === "step" || by.kind === "resource" ? by.kind : `${by.kind}\u0000${by.key}`;

/** Round LM-C48: the legend entry's cases in words, and what keeps them ("cases through “Rückfrage”"). */
export function dottedEntryText(by: DottedColorBy, label: string): string {
  if (by.kind === "step") return `cases through “${label}”`;
  if (by.kind === "resource") return `cases “${label}” worked on`;
  return `cases with ${by.key} “${label}”`;
}

/** Round LM-C48: the events and cases (rows) of one colour key. */
export function dottedKeyCounts(chart: Pick<DottedChart, "dots">, keys: ArrayLike<number>, key: number): { events: number; cases: number } {
  const { count, rows } = dotsOf(chart);
  let events = 0, cases = 0, row = -1;
  // The dots stand row after row.
  for (let i = 0; i < count; i++) if (keys[i] === key) { events++; if (rows[i] !== row) { row = rows[i]; cases++; } }
  return { events, cases };
}

/** The dots of one row: their time and their time since the case's first one. */
function rowDots(chart: DottedChart, row: number): { time: number; offset: number }[] {
  const { count, rows, times, offsets } = dotsOf(chart), found: { time: number; offset: number }[] = [];
  for (let i = 0; i < count; i++) if (rows[i] === row) found.push({ time: times[i], offset: offsets[i] });
  return found;
}

const ORDERS: Array<[DottedOrder, string]> = [["start", "when they started"], ["duration", "how long they took"], ["end", "when they ended"]];

export function DottedChartView({ data, onKeep, onFilter, onKeepResource, busy = false, marked = null, onClearMark }: DottedChartViewProps) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  // Round LM-C48: rows by start, length or end; time as dates or since each case started; dots coloured by a column.
  const [order, setOrder] = useState<DottedOrder>("start");
  const [relative, setRelative] = useState(false);
  // Round LM-C259: counted from each case's start the chart needs no part of the log's time.
  const near = useNearDates(traces), within = near.main && relative ? near.far?.within ?? null : near.within;
  // Round MM: a big chart is laid out in slices; another order keeps the last one on show until it is ready.
  const laidOut = useSlicedKept(() => buildDottedChartSlices(traces, order, within), [traces, order, within], [traces, within], !(data.event_count > LAID_OUT_AT_ONCE)), chart = laidOut ?? NO_CHART;
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const columns = useMemo(() => dottedColorColumns(traces), [traces]);
  const [colorBy, setColorBy] = useState("step");
  const column = columns.find((entry) => colorId(entry.by) === colorBy) ?? columns[0];
  const activityNames = useMemo(() => data.activities.map((activity) => activity.name), [data]);
  const coloring = useMemo(() => dottedKeys(chart, traces, column.by, activityNames), [chart, traces, column, activityNames]);
  const palette = useMemo(() => dottedPalette(chart, coloring.keys), [chart, coloring]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => setFocus(null), [traces, colorBy]);
  const dotCount = dotsOf(chart).count, raster = dotCount > DOTTED_SVG_LIMIT;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const image = useDottedRaster(canvasRef, raster ? chart : null, palette, focus, coloring.keys, relative);
  // Round LM-C6: a press and drag across the dots picks a time frame (shares of the plot's width).
  const [picked, setPicked] = useState<readonly [number, number] | null>(null);
  const dragging = useRef(false);
  useEffect(() => setPicked(null), [chart, relative]);
  // Round LM-C48: the case under the pointer.
  const [hoverRow, setHoverRow] = useState<number | null>(null);
  useEffect(() => setHoverRow(null), [chart]);
  // Round LM-C49: a click (a press without a drag) on a case's row opens that case in the Event log.
  const openCase = useOpenCase();
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  // A picked colour's dots are drawn after the muted ones, so none hides under grey (the image does the same).
  const drawOrder = useMemo(() => {
    if (raster) return [];
    const all = Array.from({ length: dotCount }, (_, i) => i);
    if (focus === null) return all;
    const muted = (i: number) => dotColor(palette, coloring.keys[i], focus) === MUTED_COLOR;
    return [...all.filter(muted), ...all.filter((i) => !muted(i))];
  }, [dotCount, raster, focus, palette, coloring]);
  const focused = useMemo(() => focus === null || focus === OTHER_STEPS ? null : dottedKeyCounts(chart, coloring.keys, focus), [chart, coloring, focus]);
  // Round LM-C50: the marked case's row (-1 when the chart does not hold it) and its dots.
  const markedRow = useMemo(() => {
    if (!marked) return null;
    const index = traces.findIndex((trace) => trace.case_id === marked.id);
    return index < 0 ? -1 : chart.rowTraces?.indexOf(index) ?? -1;
  }, [marked, traces, chart]);
  const markedDots = useMemo(() => markedRow === null || markedRow < 0 ? [] : rowDots(chart, markedRow), [chart, markedRow]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  // Scrolled to the marked row when asked (again a moment later, once the views above have laid out).
  useEffect(() => {
    if (!marked || markedRow === null || markedRow < 0) return;
    const scroll = () => {
      const svg = svgRef.current;
      if (!svg || typeof window === "undefined" || !window.scrollTo) return;
      const box = svg.getBoundingClientRect();
      const { y: rowY, height: svgHeight } = dottedGeometry(chart, relative);
      const top = box.top + window.scrollY + (rowY(markedRow) / svgHeight) * box.height;
      window.scrollTo({ top: Math.max(0, top - window.innerHeight / 2) });
    };
    scroll();
    const timer = setTimeout(scroll, 400);
    return () => clearTimeout(timer);
  }, [marked?.serial, markedRow]);

  if (load.status === "loading" || load.status === "error" || (load.status === "unavailable" && !!data.trace_summary)) {
    return (
      <section className="panel reveal">
        <div className="panel-head">
          <h2>Dotted Chart</h2>
        </div>
        <TraceLoadNote load={load} />
      </section>
    );
  }

  if (!laidOut) {
    return (
      <section className="panel reveal">
        <div className="panel-head">
          <h2>Dotted Chart</h2>
        </div>
        <p className="empty-note" role="status">Drawing {numberFormat.format(data.event_count)} events…</p>
      </section>
    );
  }

  if (chart.rowCount === 0) {
    return (
      <section className="panel reveal">
        <div className="panel-head">
          <h2>Dotted Chart</h2>
        </div>
        <p className="empty-note">
          This log carries no parseable event timestamps, so there is nothing to
          plot over time.
        </p>
      </section>
    );
  }

  const { height, at, y, plotH } = dottedGeometry(chart, relative);
  // Round LM-C148: a log of an afternoon had one date below it and no times. The day is named again where another one begins.
  const spanned = chart.maxTime - chart.minTime, axis = (time: number, before: number | null) => {
    if (spanned >= 4 * 86_400_000) return clockDay(clock, time);
    const text = clockText(clock, time, spanned < 600_000 ? "second" : "minute");
    return before !== null && clockDay(clock, before) === text.slice(0, 10) ? text.slice(11) : text;
  };
  const pickable = onKeep && !relative ? onKeep : undefined;
  const shareAt = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const svgX = box.width > 0 ? ((event.clientX - box.left) / box.width) * WIDTH : PAD;
    return (svgX - PAD) / (WIDTH - 2 * PAD);
  };
  const rowAt = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.height <= 0) return null;
    const svgY = ((event.clientY - box.top) / box.height) * height;
    const row = chart.rowCount <= 1 ? 0 : Math.round(((svgY - PAD) / plotH) * (chart.rowCount - 1));
    return Math.min(chart.rowCount - 1, Math.max(0, row));
  };
  const press = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    pressedAt.current = { x: event.clientX, y: event.clientY };
    if (!pickable) return;
    const share = Math.min(1, Math.max(0, shareAt(event)));
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPicked([share, share]);
  };
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging.current) { setHoverRow(rowAt(event)); return; }
    const share = Math.min(1, Math.max(0, shareAt(event)));
    setPicked(current => current ? [current[0], share] : [share, share]);
  };
  const release = () => {
    if (!dragging.current) return;
    dragging.current = false;
    // A click (no real drag) lets the pick go.
    // A new tuple, so the pick shows even when the last move left it as it was.
    setPicked(current => current && Math.abs(current[1] - current[0]) * (WIDTH - 2 * PAD) >= 3 ? [current[0], current[1]] : null);
  };
  const up = (event: ReactPointerEvent<SVGSVGElement>) => {
    const from = pressedAt.current;
    pressedAt.current = null;
    release();
    // Round LM-C351: a finger sees which case it is on only once it has tapped; the line that says so opens it.
    if (event.pointerType === "touch") { if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= 10) setHoverRow(rowAt(event)); return; }
    if (!openCase || !from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) return;
    const row = rowAt(event);
    const trace = row === null ? undefined : traces[chart.rowTraces?.[row] ?? -1];
    if (trace) openCase(trace.case_id, "the dotted chart");
  };
  const pick = picked && !dragging.current && pickable ? (() => {
    // Whole minutes, as the time frame goes to the Filters panel, so the counts are what it keeps.
    const low = Math.floor(dottedTimeAt(chart, Math.min(...picked)) / 60_000) * 60_000;
    const high = Math.ceil(dottedTimeAt(chart, Math.max(...picked)) / 60_000) * 60_000;
    const counts = dottedRangeCounts(chart, low, high);
    const from = clockInputValue(clock, low, "down"), to = clockInputValue(clock, high, "up");
    return { counts, from, to, label: `${clockText(clock, low, "minute")} to ${clockText(clock, high, "minute")}` };
  })() : null;
  // A case's events and span in words ("8 events, 21 Mar 2025 23:07 to 28 Mar 2025 13:06 (6.6d)").
  const caseLine = (trace: Trace | undefined) => {
    if (!trace) return "";
    let first = Infinity, last = -Infinity;
    for (const time of eventInstants(trace.events)) if (!Number.isNaN(time)) { first = Math.min(first, time); last = Math.max(last, time); }
    return `${counted(trace.events.length, "event")}, ${clockText(clock, first, "minute")} to ${clockText(clock, last, "minute")} (${longDuration((last - first) / 1000)})`;
  };
  const hovered = hoverRow !== null && !pick ? (() => {
    const trace = traces[chart.rowTraces?.[hoverRow] ?? -1];
    if (!trace) return null;
    return <>{`Case ${trace.case_id}: ${caseLine(trace)}`}{openCase && <><span className="with-mouse"> · click to open it in the Event log</span><button type="button" className="link-button with-finger" onClick={() => openCase(trace.case_id, "the dotted chart")}>Open it in the Event log</button></>}</>;
  })() : null;
  const by = column.by;
  const valueWord = by.kind === "step" ? "step" : "value";
  const focusLabel = focus === null || focus === OTHER_STEPS ? null : coloring.labels[focus] ?? null;
  const keepable = focusLabel !== null && focusLabel !== DOTTED_NONE && (by.kind === "resource" ? !!onKeepResource : !!onFilter);
  const sendKeep = (keep: boolean) => {
    if (focusLabel === null || !focused) return;
    if (by.kind === "resource") { onKeepResource?.(focusLabel, keep); return; }
    const row: AttributeValueRow = { label: focusLabel, value: focusLabel, cases: focused.cases, events: focused.events, median: null, mean: null };
    if (by.kind === "step") onFilter?.({ key: "concept:name", level: "event", keep, row, shown: traces, valueStep: focus! });
    else onFilter?.({ key: by.key, level: by.kind, keep, row, shown: traces });
  };
  const nameOf = (key: number) => by.kind === "step" ? data.activities[key]?.name ?? `Activity ${key}` : coloring.labels[key] ?? "";

  return (
    <section className="panel reveal dotted-panel">
      <div className="panel-head">
        <h2>Dotted Chart</h2>
        <span className="panel-meta">
          {numberFormat.format(chart.rowCount)} cases ·{" "}
          {numberFormat.format(dotCount)} events{relative ? " · time since each case started" : withCaption("", clock, true)}
        </span>
      </div>
      <div className="dotted-controls">
        <label>Colour by{" "}
          <select aria-label="Colour by" value={colorId(by)} onChange={(event) => setColorBy(event.target.value)}>
            {columns.map((entry) => <option key={colorId(entry.by)} value={colorId(entry.by)}>{entry.label}{entry.values ? ` (${entry.values} values)` : ""}</option>)}
          </select>
        </label>
        <label>Cases by{" "}
          <select aria-label="Cases by" value={order} onChange={(event) => setOrder(event.target.value as DottedOrder)}>
            {ORDERS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        <label>Time{" "}
          <select aria-label="Time" value={relative ? "relative" : "date"} onChange={(event) => setRelative(event.target.value === "relative")}>
            <option value="date">by date</option>
            <option value="relative">since each case started</option>
          </select>
        </label>
      </div>
      {(near.far || !relative) && <FarDatesLine near={near} clock={clock} />}
      {/* Round LM-C352: the canvas lies under the drawing, not in it: Safari neither scales a canvas inside a drawing nor puts it in a saved picture. */}
      <div className="dotted-plot">
        {raster && <canvas ref={canvasRef} className="dotted-raster" aria-hidden="true" />}
        <svg
          ref={svgRef}
          className={pickable ? "dotted-chart dotted-pickable" : openCase ? "dotted-chart dotted-openable" : "dotted-chart"}
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label={`Events plotted over ${relative ? "the time since each case started" : "time"}, one row per case, ${order === "duration" ? "the longest on top" : order === "end" ? "the first to end on top" : "the first to start on top"}`}
          onPointerDown={press}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => { pressedAt.current = null; release(); }}
          onPointerLeave={(event) => { if (event.pointerType !== "touch") setHoverRow(null); }}
        >
          {drawOrder.map((i) => {
            const event = chart.events[i];
            return (
              <circle
                key={i}
                cx={at(event).toFixed(1)}
                cy={y(event.row).toFixed(1)}
                r={DOT_RADIUS}
                fill={dotColor(palette, coloring.keys[i], focus)}
                fillOpacity={DOT_OPACITY}
              />
            );
          })}
          {markedRow !== null && markedRow >= 0 && (
            <g className="dotted-marked">
              <line x1={PAD} x2={WIDTH - PAD} y1={y(markedRow)} y2={y(markedRow)} />
              {markedDots.map((event, i) => <circle key={i} cx={at(event).toFixed(1)} cy={y(markedRow).toFixed(1)} r={DOT_RADIUS * 2.4} />)}
            </g>
          )}
          {hoverRow !== null && !pick && !dragging.current && (
            <line className="dotted-hover" x1={PAD} x2={WIDTH - PAD} y1={y(hoverRow)} y2={y(hoverRow)} />
          )}
          {picked && (
            <rect className="work-selection" x={PAD + Math.min(...picked) * (WIDTH - 2 * PAD)} y={0}
              width={Math.max(1, Math.abs(picked[1] - picked[0]) * (WIDTH - 2 * PAD))} height={height} />
          )}
        </svg>
      </div>
      <div className="dotted-axis">
        {[0, 0.25, 0.5, 0.75, 1].map((share, i, shares) => relative
            ? share === 0 ? "start" : `+${formatDuration((share * (chart.maxOffset ?? 0)) / 1000)}`
            : axis(chart.minTime + share * spanned, i ? chart.minTime + shares[i - 1] * spanned : null))
          .filter((label, i, all) => i === 0 || label !== all[i - 1])
          .map((label, i) => <span key={i}>{label}</span>)}
      </div>
      {marked && markedRow !== null && (
        <div className="dotted-marked-note" role="status">
          <span>{markedRow >= 0 ? <>Case <strong>{marked.id}</strong> is marked: {caseLine(traces[chart.rowTraces?.[markedRow] ?? -1])}.</>
            : <>Case <strong>{marked.id}</strong> is not among the {numberFormat.format(chart.rowCount)} cases shown{traces.some((trace) => trace.case_id === marked.id) ? " (its events carry no time)" : ""}.</>}</span>
          {markedRow >= 0 && openCase && <button type="button" className="btn-ghost" onClick={() => openCase(marked.id, "the dotted chart")}>Open it in the Event log</button>}
          {onClearMark && <button type="button" className="btn-ghost" onClick={onClearMark}>Clear</button>}
        </div>
      )}
      {hovered && <p className="work-readout dotted-hover-readout" role="status">{hovered}</p>}
      {!pick && !hovered && (pickable || openCase) && <p className="work-readout"><span className="with-mouse">{pickable ? `Press and drag across the dots to keep only that time${openCase ? "; click a case to open it in the Event log" : ""}.` : "Click a case to open it in the Event log."}</span><span className="with-finger">{pickable ? `Draw a finger sideways across the dots to keep only that time${openCase ? "; tap a case to see which one it is" : ""}.` : "Tap a case to see which one it is."}</span></p>}
      {pick && pickable && (
        <div className="work-pick" role="region" aria-label="Picked time frame">
          <p>
            <strong>{pick.label}</strong>: {counted(pick.counts.events, "event")}, {counted(pick.counts.touching, "case")} active
            {pick.counts.inside !== pick.counts.touching ? <> ({numberFormat.format(pick.counts.inside)} of them started and finished in it)</> : null}.
          </p>
          <div className="query-actions">
            <button className="btn-open" disabled={busy || pick.counts.touching === 0} onClick={() => pickable(wallInputWithOffset(clock, pick.from), wallInputWithOffset(clock, pick.to), "traces_intersecting")}
              title="Keep every case with an event in this time frame, with all its events">Keep the {numberFormat.format(pick.counts.touching)} cases active in it</button>
            {pick.counts.started > 0 && pick.counts.started !== pick.counts.touching && (
              <button className="btn-ghost" disabled={busy} onClick={() => pickable(wallInputWithOffset(clock, pick.from), wallInputWithOffset(clock, pick.to), "traces_starting")}
                title="Keep the cases whose first event lies in this time frame, with all their events, however long they ran">Keep the {numberFormat.format(pick.counts.started)} cases started in it</button>
            )}
            <button className="btn-ghost" disabled={busy || pick.counts.events === 0} onClick={() => pickable(wallInputWithOffset(clock, pick.from), wallInputWithOffset(clock, pick.to), "events")}
              title="Keep only the events in this time frame (cases are cut at its edges)">Keep only the events in it</button>
            <button className="btn-ghost" onClick={() => setPicked(null)}>Clear</button>
          </div>
        </div>
      )}
      {raster && (
        <p className="empty-note dotted-raster-note" role="status">
          {image
            ? `The ${numberFormat.format(dotCount)} events are drawn as one image, which keeps the view responsive.`
            : image === null
              ? `This browser could not draw the ${numberFormat.format(dotCount)} events.`
              : `Drawing ${numberFormat.format(dotCount)} events…`}
        </p>
      )}
      <ul className="dotted-legend" aria-label={`${column.label} by colour; click one to show it alone`}>
        {palette.legend.map(([id, events]) => (
          <li key={id}>
            <button type="button" className={focus === id ? "dotted-key on" : "dotted-key"} aria-pressed={focus === id}
              onClick={() => setFocus(focus === id ? null : id)} title={`${numberFormat.format(events)} events; click to show only this ${valueWord}`}>
              <i style={{ background: palette.colors.get(id) }} />
              {nameOf(id)}
            </button>
          </li>
        ))}
        {palette.other.steps > 0 && (
          <li>
            <button type="button" className={focus === OTHER_STEPS ? "dotted-key on" : "dotted-key"} aria-pressed={focus === OTHER_STEPS}
              onClick={() => setFocus(focus === OTHER_STEPS ? null : OTHER_STEPS)} title={`${numberFormat.format(palette.other.events)} events; click to show only these ${valueWord}s`}>
              <i style={{ background: OTHER_COLOR }} />
              {numberFormat.format(palette.other.steps)} other {palette.other.steps === 1 ? valueWord : `${valueWord}s`}
            </button>
          </li>
        )}
      </ul>
      {focused && focusLabel !== null && (
        <div className="dotted-focus" role="region" aria-label="Picked colour">
          <p>
            <strong>{by.kind === "step" ? `“${focusLabel}”` : focusLabel === DOTTED_NONE ? `No ${column.label.toLowerCase() === "resource" ? "resource" : column.label}` : `${column.label} “${focusLabel}”`}</strong>:{" "}
            {counted(focused.events, "event")} in {numberFormat.format(focused.cases)} of {counted(chart.rowCount, "case")}.
          </p>
          {keepable && (
            <div className="query-actions">
              <button className="btn-open" disabled={busy} onClick={() => sendKeep(true)} title={`Keep only the ${dottedEntryText(by, focusLabel)}`}
                aria-label={`Keep the ${dottedEntryText(by, focusLabel)}`}>Keep these {numberFormat.format(focused.cases)} cases</button>
              <button className="btn-ghost" disabled={busy || focused.cases >= chart.rowCount} onClick={() => sendKeep(false)} title={`Leave out the ${dottedEntryText(by, focusLabel)}`}
                aria-label={`Leave out the ${dottedEntryText(by, focusLabel)}`}>Leave them out</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
