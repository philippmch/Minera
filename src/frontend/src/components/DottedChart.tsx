import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { type MineraExport, numberFormat } from "../types";
import { buildDottedChart, type DottedChart } from "../dotted-chart";
import { loadedTraces, useTraces } from "../mine-traces";
import { TraceLoadNote } from "./TraceLoadNote";
import { clockCaption, clockDay, clockInputValue, clockText, dataClock, wallInputWithOffset } from "../log-clock";
import type { TimeFilterMode } from "../api";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";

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

/** Colours by event count: the most frequent steps first, ties by first appearance. */
export function dottedPalette(chart: DottedChart): DottedPalette {
  const counts = new Map<number, number>();
  for (const event of chart.events) counts.set(event.activity, (counts.get(event.activity) ?? 0) + 1);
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

/** The plot's height and the mapping of an event to its dot's centre. */
function dottedGeometry(chart: DottedChart) {
  const span = Math.max(1, chart.maxTime - chart.minTime);
  const plotW = WIDTH - 2 * PAD;
  const plotH = Math.min(
    MAX_PLOT_HEIGHT,
    Math.max(MIN_PLOT_HEIGHT, chart.rowCount * ROW_STEP),
  );
  const height = plotH + 2 * PAD;
  const x = (time: number) => PAD + ((time - chart.minTime) / span) * plotW;
  const y = (row: number) =>
    PAD + (chart.rowCount <= 1 ? plotH / 2 : (row / (chart.rowCount - 1)) * plotH);
  return { height, x, y };
}

/**
 * The dots of a large chart as a PNG data URL: undefined while it is drawn,
 * null when this browser could not draw it.
 */
function useDottedRaster(chart: DottedChart | null, palette: DottedPalette | null, focus: number | null): string | null | undefined {
  const [image, setImage] = useState<{ chart: DottedChart; focus: number | null; url: string | null } | null>(null);
  useEffect(() => {
    if (!chart || !palette || typeof document === "undefined") return;
    const { height, x, y } = dottedGeometry(chart);
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH * scale;
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext("2d");
    if (!context) { setImage({ chart, focus, url: null }); return; }
    context.scale(scale, scale);
    context.globalAlpha = DOT_OPACITY;
    // One path per colour: hundreds of thousands of separate fills are slow.
    // Muted dots first, so the focused step draws on top.
    const byColor = new Map<string, number[]>();
    chart.events.forEach((event, index) => {
      const color = dotColor(palette, event.activity, focus);
      const list = byColor.get(color);
      if (list) list.push(index); else byColor.set(color, [index]);
    });
    const order = [...byColor].sort((a, b) => Number(b[0] === MUTED_COLOR) - Number(a[0] === MUTED_COLOR) || Number(b[0] === OTHER_COLOR) - Number(a[0] === OTHER_COLOR));
    for (const [color, indices] of order) {
      context.fillStyle = color;
      context.beginPath();
      for (const index of indices) {
        const event = chart.events[index];
        const cx = x(event.time), cy = y(event.row);
        context.moveTo(cx + DOT_RADIUS, cy);
        context.arc(cx, cy, DOT_RADIUS, 0, 2 * Math.PI);
      }
      context.fill();
    }
    let url: string | null;
    try { url = canvas.toDataURL("image/png"); } catch { url = null; }
    setImage({ chart, focus, url });
  }, [chart, palette, focus]);
  return chart && image?.chart === chart && image.focus === focus ? image.url : undefined;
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
export function dottedRangeCounts(chart: Pick<DottedChart, "events" | "rowCount">, from: number, to: number): { events: number; touching: number; inside: number } {
  const low = Math.min(from, to), high = Math.max(from, to);
  const first = new Array<number>(chart.rowCount).fill(Infinity), last = new Array<number>(chart.rowCount).fill(-Infinity);
  const hit = new Uint8Array(chart.rowCount);
  let events = 0;
  for (const event of chart.events) {
    if (event.time < first[event.row]) first[event.row] = event.time;
    if (event.time > last[event.row]) last[event.row] = event.time;
    if (event.time >= low && event.time <= high) { events++; hit[event.row] = 1; }
  }
  let touching = 0, inside = 0;
  for (let row = 0; row < chart.rowCount; row++) {
    if (!hit[row]) continue;
    touching++;
    if (first[row] >= low && last[row] <= high) inside++;
  }
  return { events, touching, inside };
}

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;

interface DottedChartViewProps {
  data: MineraExport;
  /**
   * Round LM-C6: filter the log to a time frame dragged across the chart, as
   * the Filters panel's time frame (From/To on the log's clock) and what it keeps.
   */
  onKeep?: (from: string, to: string, mode: TimeFilterMode) => void;
  busy?: boolean;
}

export function DottedChartView({ data, onKeep, busy = false }: DottedChartViewProps) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const chart = useMemo(() => buildDottedChart(traces), [traces]);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const palette = useMemo(() => dottedPalette(chart), [chart]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => setFocus(null), [chart]);
  const raster = chart.events.length > DOTTED_SVG_LIMIT;
  const image = useDottedRaster(raster ? chart : null, palette, focus);
  // Round LM-C6: a press and drag across the dots picks a time frame (shares of the plot's width).
  const [picked, setPicked] = useState<readonly [number, number] | null>(null);
  const dragging = useRef(false);
  useEffect(() => setPicked(null), [chart]);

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

  const { height, x, y } = dottedGeometry(chart);
  const day = (time: number) => clockDay(clock, time);
  const shareAt = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const svgX = box.width > 0 ? ((event.clientX - box.left) / box.width) * WIDTH : PAD;
    return (svgX - PAD) / (WIDTH - 2 * PAD);
  };
  const press = onKeep ? (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const share = Math.min(1, Math.max(0, shareAt(event)));
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPicked([share, share]);
  } : undefined;
  const move = onKeep ? (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging.current) return;
    const share = Math.min(1, Math.max(0, shareAt(event)));
    setPicked(current => current ? [current[0], share] : [share, share]);
  } : undefined;
  const release = onKeep ? () => {
    if (!dragging.current) return;
    dragging.current = false;
    // A click (no real drag) lets the pick go.
    // A new tuple, so the pick shows even when the last move left it as it was.
    setPicked(current => current && Math.abs(current[1] - current[0]) * (WIDTH - 2 * PAD) >= 3 ? [current[0], current[1]] : null);
  } : undefined;
  const pick = picked && !dragging.current && onKeep ? (() => {
    // Whole minutes, as the time frame goes to the Filters panel, so the counts are what it keeps.
    const low = Math.floor(dottedTimeAt(chart, Math.min(...picked)) / 60_000) * 60_000;
    const high = Math.ceil(dottedTimeAt(chart, Math.max(...picked)) / 60_000) * 60_000;
    const counts = dottedRangeCounts(chart, low, high);
    const from = clockInputValue(clock, low, "down"), to = clockInputValue(clock, high, "up");
    return { counts, from, to, label: `${clockText(clock, low, "minute")} to ${clockText(clock, high, "minute")}` };
  })() : null;

  return (
    <section className="panel reveal dotted-panel">
      <div className="panel-head">
        <h2>Dotted Chart</h2>
        <span className="panel-meta">
          {numberFormat.format(chart.rowCount)} cases ·{" "}
          {numberFormat.format(chart.events.length)} events · sorted by start · {clockCaption(clock)}
        </span>
      </div>
      <svg
        className={onKeep ? "dotted-chart dotted-pickable" : "dotted-chart"}
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label="Events plotted over time, one row per case"
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
      >
        {raster
          ? image && <image href={image} x={0} y={0} width={WIDTH} height={height} preserveAspectRatio="none" />
          : chart.events.map((event, i) => (
              <circle
                key={i}
                cx={x(event.time).toFixed(1)}
                cy={y(event.row).toFixed(1)}
                r={DOT_RADIUS}
                fill={dotColor(palette, event.activity, focus)}
                fillOpacity={DOT_OPACITY}
              />
            ))}
        {picked && (
          <rect className="work-selection" x={PAD + Math.min(...picked) * (WIDTH - 2 * PAD)} y={0}
            width={Math.max(1, Math.abs(picked[1] - picked[0]) * (WIDTH - 2 * PAD))} height={height} />
        )}
      </svg>
      <div className="dotted-axis">
        {[0, 0.25, 0.5, 0.75, 1].map((share) => day(chart.minTime + share * (chart.maxTime - chart.minTime)))
          .filter((label, i, all) => i === 0 || label !== all[i - 1])
          .map((label, i) => <span key={i}>{label}</span>)}
      </div>
      {onKeep && !pick && <p className="work-readout">Press and drag across the dots to keep only that time.</p>}
      {pick && onKeep && (
        <div className="work-pick" role="region" aria-label="Picked time frame">
          <p>
            <strong>{pick.label}</strong>: {counted(pick.counts.events, "event")}, {counted(pick.counts.touching, "case")} active
            {pick.counts.inside !== pick.counts.touching ? <> ({numberFormat.format(pick.counts.inside)} of them started and finished in it)</> : null}.
          </p>
          <div className="query-actions">
            <button className="btn-open" disabled={busy || pick.counts.touching === 0} onClick={() => onKeep(wallInputWithOffset(clock, pick.from), wallInputWithOffset(clock, pick.to), "traces_intersecting")}
              title="Keep every case with an event in this time frame, with all its events">Keep the {numberFormat.format(pick.counts.touching)} cases active in it</button>
            <button className="btn-ghost" disabled={busy || pick.counts.events === 0} onClick={() => onKeep(wallInputWithOffset(clock, pick.from), wallInputWithOffset(clock, pick.to), "events")}
              title="Keep only the events in this time frame (cases are cut at its edges)">Keep only the events in it</button>
            <button className="btn-ghost" onClick={() => setPicked(null)}>Clear</button>
          </div>
        </div>
      )}
      {raster && (
        <p className="empty-note dotted-raster-note" role="status">
          {image
            ? `The ${numberFormat.format(chart.events.length)} events are drawn as one image, which keeps the view responsive.`
            : image === null
              ? `This browser could not draw the ${numberFormat.format(chart.events.length)} events.`
              : `Drawing ${numberFormat.format(chart.events.length)} events…`}
        </p>
      )}
      <ul className="dotted-legend" aria-label="Steps by colour; click one to show it alone">
        {palette.legend.map(([id, events]) => (
          <li key={id}>
            <button type="button" className={focus === id ? "dotted-key on" : "dotted-key"} aria-pressed={focus === id}
              onClick={() => setFocus(focus === id ? null : id)} title={`${numberFormat.format(events)} events; click to show only this step`}>
              <i style={{ background: palette.colors.get(id) }} />
              {data.activities[id]?.name ?? `Activity ${id}`}
            </button>
          </li>
        ))}
        {palette.other.steps > 0 && (
          <li>
            <button type="button" className={focus === OTHER_STEPS ? "dotted-key on" : "dotted-key"} aria-pressed={focus === OTHER_STEPS}
              onClick={() => setFocus(focus === OTHER_STEPS ? null : OTHER_STEPS)} title={`${numberFormat.format(palette.other.events)} events; click to show only these steps`}>
              <i style={{ background: OTHER_COLOR }} />
              {numberFormat.format(palette.other.steps)} other {palette.other.steps === 1 ? "step" : "steps"}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
