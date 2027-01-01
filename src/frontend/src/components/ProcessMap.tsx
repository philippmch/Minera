import { longDuration, workingDuration } from "../timing-overview";
import { NodeName } from "./NodeName";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StepRenameAction } from "./StepRenameFields";
import { type GraphLayout, type ViewBox, edgeKey } from "../layout";
import { outOfView, outOfViewWords, panViewBox, readableViewBox, readableViewBoxAt, zoomViewBoxAt } from "../graph-viewport";
import { useMapFingers } from "../map-fingers";
import { useWholePicture } from "../whole-picture";
import { MapHint } from "./MapHint";
import { type DurationStats, formatDuration, numberFormat, START, END } from "../types";
import { FOLDED_WHOLE } from "../model-layouts";
import { edgeHeat, HEAT_LABELS } from "../process-map-heat";
import { placeMapLabels } from "../edge-labels";
import { type ActivityDetails, type PathDetails, waitBound } from "../map-details";
import type { SpanMeasure } from "../attribute-breakdown";
import type { StartSource } from "../step-durations";
import { amountShare, amountShort, amountText } from "../case-amounts";
import type { MapAmount } from "./MapAmounts";
import { MapCaseList } from "./MapCaseList";
import { EndingWhy, EndMark, PathWhy, StepCounts, StepSpanFromStep, StepStayLine, StepWhy, type MapCases } from "./PathWhy";

interface Highlight {
  edges: Set<string>;
  nodes: Set<number>;
}

export type MapMode = "frequency" | "performance" | "amount";

/** Round LM-C9: the performance view in working hours, measured on the cases in the browser. */
export interface MapWorking {
  /** The "Count working hours only" control, shown in the performance view. */
  control: ReactNode;
  /** Waits by edge key while working hours are counted, or (round LM-C41) to the next step's start on a log with a start column; null for the server's figures. */
  waits: Map<string, DurationStats> | null;
  /** Round LM-C13: the working waits of every path, hidden activities kept (for the paths table). */
  allWaits?: Map<string, DurationStats> | null;
  caseDuration?: DurationStats;
  /** Round LM-C40: on the calendar, from each case's first step start, when the log has a start column and its cases are at hand. */
  startCaseDuration?: DurationStats;
  /** A short label of a working duration ("4.6 wh"). */
  label: (seconds: number) => string;
  /** Hours of a working day of the schedule (the "wd" of the labels). */
  dayHours: number;
  /** Round LM-C25: how the waits are counted while working hours are (for the reasons a path waits). */
  measure?: SpanMeasure;
  /** Round LM-C41: the start column the waits run to. */
  starts?: StartSource;
  /** Said beside the case figures ("in working hours, a working day is 8 h"), or while the cases load. */
  note?: ReactNode;
}

/** A filter asked for from the details of a clicked activity or path. */
export type MapFilterRequest =
  | { kind: "activity"; name: string; keep: boolean }
  | { kind: "path"; from: string; to: string; keep: boolean }
  /** Cases that start (or end) with the activity: from a START (or END) path. */
  | { kind: "start"; name: string; keep: boolean }
  | { kind: "end"; name: string; keep: boolean }
  /** Round LM-C10: the cases of a duration band of the Timing view (seconds; working time when `working`). */
  | { kind: "duration"; min?: number; max?: number; working: boolean }
  /** Round LM-C11: the cases whose wait from `from` directly to `to` is in the bounds (seconds; working time when `working`). */
  | { kind: "pathWait"; from: string; to: string; min?: number; max?: number; working: boolean }
  /** Round LM-C56: the cases whose time from `from` to `to` (first reached, then first reached after it) is in the bounds. */
  | { kind: "stepSpan"; from: string; to: string; min?: number; max?: number; working: boolean; remove?: boolean }
  /** Round LM-C25: the cases picked by id (those with a value on a path's first step), with the filter's words. */
  | { kind: "cases"; ids: string[]; keep: boolean; text: string }
  /** Round LM-C43: a step given another name (another step's name merges the two). */
  | { kind: "rename"; name: string; to: string };

/** What a click on an activity or a path shows, and the filters it offers (when the log can be filtered). */
export interface MapDetailsSource {
  activity: (id: number) => ActivityDetails;
  path: (source: number, target: number) => PathDetails;
  onFilter?: (request: MapFilterRequest) => void;
  busy?: boolean;
  /** Round LM-C25: the log's cases, loaded on a click, to say why a path waits and how the cases ending at a step end. */
  cases?: MapCases;
  /** Round LM-C43: the steps on the map, offered as names when a step is renamed (to merge it with one). */
  stepNames?: readonly string[];
}

export type Picked = { kind: "node"; id: number } | { kind: "edge"; source: number; target: number };

const share = (part: number, whole: number) => whole > 0 ? ` (${part / whole >= 0.1 ? Math.round(part / whole * 100) : Math.round(part / whole * 1000) / 10}%)` : "";
/** The succession filter takes "a -> b" pairs joined by commas, so names holding either cannot be sent. */
const pathFilterable = (from: string, to: string) => ![from, to].some((name) => name.includes(",") || name.includes("->"));

export function DetailsCard({ picked, source, onClose, format = longDuration, workingDayHours, measure, starts, amount }: { picked: Picked; /** Round LM-C95: what the cases there are worth, on the map by amounts. */ amount?: MapAmount; source: MapDetailsSource; onClose: () => void; format?: (seconds: number) => string; /** Set when the waits shown are working time (round LM-C11). */ workingDayHours?: number;
  /** Round LM-C25: how the waits shown are counted (working hours), for the reasons a path waits. */ measure?: SpanMeasure;
  /** Round LM-C41: the waits shown run to the next step's start (a start column); its Keep goes by the cases' ids. */
  starts?: { source: StartSource } }) {
  const filter = source.onFilter;
  const worthLine = (value: number | undefined) => amount?.worth && value !== undefined && <><dt>{amount.label}</dt><dd>{amountText(value)}{amountShare(value, amount.worth.total) === null ? "" : share(value, amount.worth.total)}</dd></>;
  if (picked.kind === "node") {
    const info = source.activity(picked.id);
    return (
      <div className="map-details" role="dialog" aria-label={`Details of ${info.name}`}>
        <button className="map-details-close" aria-label="Close details" onClick={onClose}>×</button>
        <h3>{info.name}</h3>
        <dl>
          {info.service && source.cases ? <StepCounts cases={source.cases} step={info.name} events={info.events} part="happens" /> : <><dt>Happens</dt><dd>{numberFormat.format(info.events)} times</dd></>}
          {info.cases !== null && <><dt>In cases</dt><dd>{numberFormat.format(info.cases)} of {numberFormat.format(info.totalCases)}{share(info.cases, info.totalCases)}</dd></>}
          {worthLine(amount?.worth?.nodes.get(info.id))}
          {info.starts > 0 && <><dt>Starts</dt><dd>{numberFormat.format(info.starts)} cases</dd></>}
          {info.ends > 0 && <><dt>Ends</dt><dd>{numberFormat.format(info.ends)} cases</dd></>}
          {/* Round LM-C28: with step starts recorded as events the map counts events; the repeats are counted in steps. */}
          {!info.service && (info.reworkCases ?? 0) > 0 && <><dt>Repeats</dt><dd>in {numberFormat.format(info.reworkCases!)} cases</dd></>}
          {info.service && source.cases && <StepCounts cases={source.cases} step={info.name} events={info.events} reworkCases={info.reworkCases} part="repeats" />}
          {/* Round LM-C58: steps recorded as moments (status changes): the time until the next step. */}
          {!info.service && source.cases && <StepStayLine cases={source.cases} step={info.name} format={format} measure={measure} />}
          {info.service && <><dt>Takes</dt><dd>{longDuration(info.service.median)} typically, {longDuration(info.service.mean)} on average{format !== longDuration ? " (calendar time)" : ""}</dd></>}
        </dl>
        {source.cases && <EndMark name={info.name} here={info.ends} withStep={info.cases} />}
        {source.cases && <MapCaseList key={`cases-${info.name}`} cases={source.cases} source={null} target={picked.id} name={`“${info.name}”`} count={info.cases} ownTime={Boolean(info.service)} format={info.service ? longDuration : format} measure={info.service ? undefined : measure} byAmount={amount !== undefined} />}
        {source.cases && info.service && info.service.max > 0 && <StepWhy cases={source.cases} step={info.name} onFilter={filter} busy={source.busy} />}
        {/* Round LM-C57: from this step to another, picked here (as Timing's "From one step to another"). */}
        {source.cases && <StepSpanFromStep key={`to-${info.name}`} cases={source.cases} step={info.name} format={format} measure={measure} dayHours={workingDayHours} onFilter={filter} busy={source.busy} />}
        {filter && (
          <div className="map-details-actions">
            <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind: "activity", name: info.name, keep: true })}>Keep cases with it</button>
            <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind: "activity", name: info.name, keep: false })}>Remove cases with it</button>
          </div>
        )}
        {filter && <StepRenameAction key={info.name} name={info.name} names={source.stepNames ?? []} busy={source.busy} onRename={(to) => filter({ kind: "rename", name: info.name, to })} />}
      </div>
    );
  }
  const info = source.path(picked.source, picked.target);
  const real = picked.source !== START && picked.target !== END;
  return (
    <div className="map-details" role="dialog" aria-label={`Details of the path from ${info.from} to ${info.to}`}>
      <button className="map-details-close" aria-label="Close details" onClick={onClose}>×</button>
      <h3>{info.from} → {info.to}</h3>
      <dl>
        <dt>Taken</dt><dd>{numberFormat.format(info.times)} times</dd>
        {info.cases !== null && <><dt>In cases</dt><dd>{numberFormat.format(info.cases)} of {numberFormat.format(info.totalCases)}{share(info.cases, info.totalCases)}</dd></>}
        {worthLine(amount?.worth?.edges.get(edgeKey(picked.source, picked.target)))}
        {info.wait && <><dt>Wait</dt><dd>{format(info.wait.median)} typically, {format(info.wait.mean)} on average, at most {format(info.wait.max)}</dd></>}
      </dl>
      {!info.direct && <p className="map-details-note">Drawn through hidden activities: in the log, other steps happen between these two.</p>}
      {source.cases && <MapCaseList key={`cases-${edgeKey(picked.source, picked.target)}`} cases={source.cases} source={picked.source} target={picked.target} name={`${info.from} → ${info.to}`} count={info.cases} format={format} measure={measure} starts={starts?.source} byAmount={amount !== undefined} />}
      {source.cases && real && info.direct && info.wait && info.wait.max > 0 && <PathWhy cases={source.cases} from={info.from} to={info.to} format={format} measure={measure} onFilter={filter} busy={source.busy} starts={starts?.source} />}
      {source.cases && !real && (() => {
        const end = picked.source !== START;
        const step = end ? picked.source : picked.target;
        if (step === START || step === END) return null;
        const node = source.activity(step);
        return <EndingWhy cases={source.cases} name={node.name} end={end} here={info.times} withStep={node.cases} />;
      })()}
      {filter && real && info.direct && pathFilterable(info.from, info.to) && (
        <div className="map-details-actions">
          <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind: "path", from: info.from, to: info.to, keep: true })}>Keep cases with this path</button>
          <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind: "path", from: info.from, to: info.to, keep: false })}>Remove cases with this path</button>
        </div>
      )}
      {filter && real && info.direct && info.wait && info.wait.max > 0 && (() => {
        // Round LM-C11: the slow (or quick) waits on this path, split at the typical wait.
        const working = workingDayHours !== undefined;
        const typical = waitBound(info.wait.median, workingDayHours);
        if (!(typical > 0)) return null;
        const shown = format(typical);
        // Round LM-C42: on a log with a start column the app has the server's path filter count from the end of one
        // step to the start of the next, as shown (LM-C41 kept those cases by id), so the wait stays in the Filters form.
        const keep = (bounds: { min?: number; max?: number }) => filter({ kind: "pathWait", from: info.from, to: info.to, ...bounds, working });
        return (
          <div className="map-details-actions">
            <button className="btn-ghost" disabled={source.busy} title="Cases in which this step directly follows the other after at least this wait"
              onClick={() => keep({ min: typical })}>Keep cases waiting {shown} or more</button>
            <button className="btn-ghost" disabled={source.busy} title="Cases in which this step directly follows the other within this wait"
              onClick={() => keep({ max: typical })}>Keep cases waiting up to {shown}</button>
          </div>
        );
      })()}
      {filter && !real && (() => {
        const kind = picked.source === START ? "start" as const : "end" as const;
        const name = kind === "start" ? info.to : info.from;
        if (name === "START" || name === "END") return null;
        const words = kind === "start" ? "start" : "end";
        return (
          <div className="map-details-actions">
            <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind, name, keep: true })}>Keep cases that {words} here</button>
            <button className="btn-ghost" disabled={source.busy} onClick={() => filter({ kind, name, keep: false })}>Remove cases that {words} here</button>
          </div>
        );
      })()}
    </div>
  );
}

export { outOfViewWords };

interface ProcessMapProps {
  layout: GraphLayout;
  threshold: number;
  maxEdgeCount: number;
  onThresholdChange: (value: number) => void;
  /** Variant selection from the side panel, if any. */
  selection: Highlight | null;
  /** Case throughput stats, when the log is timed; enables the time view. */
  caseDuration?: DurationStats;
  /** Gaps between consecutive case starts — the case arrival rate. */
  caseArrival?: DurationStats;
  /** A path-detail slider (0-100%) in place of the count threshold: the layout then holds only the paths shown. */
  paths?: {percent: number; shown: number; total: number; onChange: (percent: number) => void};
  /** An activity slider (0-100%): only the most frequent activities, with the paths through the others. */
  activities?: {percent: number; shown: number; total: number; onChange: (percent: number) => void; /** Round LM-C257: the rare steps it opened without. */ leftOff?: { text: string; all: boolean } | null};
  /** Details on click of an activity or a path. */
  details?: MapDetailsSource;
  /** Round LM-C9: working hours in the performance view. */
  working?: MapWorking;
  /** Round LM-C95: the view by what the cases are worth; absent for a log without amounts. */
  amount?: MapAmount;
  /** Round LM-C247: the map can be turned: asked for from left to right (`layout.across` says how it lies), or from top to bottom. Told the width of the map as well. */
  onTurn?: (across: boolean, width: number) => void;
  /** Round LM-C264: told once how wide the map is drawn. */
  onWidth?: (width: number) => void;
  /** Told when the view switches between frequency, performance and amounts. */
  onModeChange?: (mode: MapMode) => void;
  /** Round LM-C52: a person's or group's work lit on the map: what it stands for, and their events of each lit step. */
  /** Round LM-C237: more to choose beside the map's own, a line below them, and what is asked for on another map than of steps: the word for one of its boxes ("a phase"), what each says and its colour, and the card of the one picked. */
  controls?: ReactNode;
  aside?: ReactNode;
  thing?: string;
  figures?: ReadonlyMap<number, { text: string; color: string }>;
  card?: (picked: Picked, close: () => void) => ReactNode;
  focus?: { note: ReactNode; counts: ReadonlyMap<number, number> | null; edgeCounts?: ReadonlyMap<string, number> | null; edgeWaits?: ReadonlyMap<string, number> | null };
}

export function ProcessMap({
  layout,
  threshold,
  maxEdgeCount,
  onThresholdChange,
  selection,
  caseDuration,
  caseArrival,
  paths,
  activities,
  details,
  working,
  amount,
  onModeChange,
  onTurn,
  onWidth,
  controls,
  aside,
  thing = "an activity",
  figures,
  card,
  focus,
}: ProcessMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<ViewBox>(layout.fit);
  const [hoverNode, setHoverNode] = useState<number | null>(null);
  const [mode, setModeState] = useState<MapMode>("frequency");
  const setMode = (next: MapMode) => { setModeState(next); onModeChange?.(next); };
  // A map shown afresh starts on frequencies, and a map gone shows none: say so to whoever follows the mode.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onModeChange?.("frequency"); return () => onModeChange?.("frequency"); }, []);
  // The activity or path whose details are open (a click without dragging picks it).
  const [picked, setPicked] = useState<Picked | null>(null);
  const pickedShown = picked && (picked.kind === "node"
    ? layout.nodes.some((node) => node.id === picked.id)
    : layout.edges.some((edge) => edge.source === picked.source && edge.target === picked.target)) ? picked : null;
  const pickable = Boolean(details || card);
  const downRef = useRef<{ x: number; y: number; target: Picked | null } | null>(null);
  useEffect(() => {
    if (!pickedShown) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPicked(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickedShown]);

  // The time view is only meaningful when the log carried timestamps.
  const hasPerformance = (caseDuration?.count ?? 0) > 0;
  const showTime = mode === "performance" && hasPerformance;
  // Round LM-C95: by amounts, each path is as wide as the cases on it are worth.
  const worth = mode === "amount" ? amount?.worth ?? null : null;
  const mostWorth = useMemo(() => worth ? layout.edges.reduce((most, edge) => Math.max(most, Math.abs(worth.edges.get(edge.key) ?? 0)), 0) : 0, [worth, layout]);
  const worthShare = (edge: GraphLayout["edges"][number]) => mostWorth > 0 ? Math.abs(worth!.edges.get(edge.key) ?? 0) / mostWorth : 0;
  // Performance mode colours each edge by its wait and labels the slow ones, also on maps too dense to label every edge.
  // Round LM-C9: in working hours, each path's wait comes from the cases (paths through hidden activities too).
  const waits = showTime ? working?.waits ?? null : null;
  // Round LM-C52: a lit path waits as it did into or out of the lit person's or group's steps (calendar time; in working
  // hours every path keeps the waits of all cases, and says so).
  const focusWaits = waits ? null : focus?.edgeWaits ?? null;
  const durationOf = (edge: GraphLayout["edges"][number]) => waits ? waits.get(edge.key)?.mean : focusWaits?.get(edge.key) ?? edge.duration;
  const formatTime = waits && working ? working.label : formatDuration;
  // Round LM-C174: in words wherever there is room for them; the short form is for the labels on the arrows.
  const timeInWords = waits && working?.measure ? (seconds: number) => workingDuration(seconds, working.dayHours) : longDuration;
  const heat = useMemo(() => showTime ? edgeHeat(layout.edges.filter((edge) => edge.count >= threshold).map((edge) => ({key: edge.key, count: edge.count, duration: durationOf(edge)})), layout.showLabels) : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [showTime, layout, threshold, waits, focusWaits]);
  const shownCaseDuration = waits ? working?.caseDuration : working?.startCaseDuration ?? caseDuration;

  // Round LM-C52: a lit path counts the times it led into or out of the lit person's or group's steps.
  const labelText = (edge: GraphLayout["edges"][number]) => worth ? amountShort(worth.edges.get(edge.key) ?? 0) : showTime ? formatTime(durationOf(edge) ?? NaN) : numberFormat.format(focus?.edgeCounts?.get(edge.key) ?? edge.count);
  const labelShown = (edge: GraphLayout["edges"][number]) => edge.count >= threshold && Boolean(heat ? heat.get(edge.key)?.label && durationOf(edge) !== undefined : layout.showLabels);
  // Labels moved apart where paths run side by side.
  const labelSpots = useMemo(() => {
    const drawn = layout.edges.filter((edge) => edge.count >= threshold), texts = new Map(drawn.filter(labelShown).map((edge) => [edge.key, labelText(edge)]));
    return placeMapLabels(layout, drawn, (key) => texts.get(key) ?? null);
  },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [layout, heat, showTime, threshold, waits, focus?.edgeCounts, focusWaits, worth]);

  // A long map opens on its start at a readable size; Fit shows all of it.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    // Centre on the activities, not on the loop arcs that widen the fit to the right.
    const boxes = [...layout.nodes, ...layout.terminals];
    const centerX = boxes.length ? (Math.min(...boxes.map((box) => box.x - box.w / 2)) + Math.max(...boxes.map((box) => box.x + box.w / 2))) / 2 : undefined;
    // Round LM-C247: from left to right it opens on its left end.
    const begin = layout.terminals.find((box) => box.id === START)?.y ?? layout.fit.y + layout.fit.h / 2;
    const room = svg?.getBoundingClientRect(), whole = room && (layout.folded || !layout.across) && Math.max(layout.fit.w / room.width, layout.fit.h / room.height) <= FOLDED_WHOLE;
    setView(!svg ? layout.fit : layout.across ? readableViewBoxAt(layout.fit, svg.getBoundingClientRect(), begin, whole ? FOLDED_WHOLE : undefined) : readableViewBox(layout.fit, svg.getBoundingClientRect(), centerX, whole ? FOLDED_WHOLE : undefined));
  }, [layout]);

  // A map that begins from left to right (as it was left the last time, or as all of it can be read) learns here how wide it is.
  useLayoutEffect(() => { onWidth?.(svgRef.current?.clientWidth ?? 0); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // React registers wheel listeners as passive, so zooming needs a manual
  // non-passive listener to be able to preventDefault page scrolling.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(event.deltaY * 0.0016);
      const rect = svg.getBoundingClientRect();
      setView((view) => {
        const newW = Math.min(Math.max(view.w * factor, 120), layout.fit.w * 4);
        return zoomViewBoxAt(view, rect, event.clientX, event.clientY, newW);
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [layout]);

  // Round LM-C86: a map that opens on its start says what lies outside the view, so its end is not taken for missing.
  const hidden = useMemo(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect ? outOfViewWords(outOfView(view, rect, layout.nodes).length, layout.nodes.length, outOfView(view, rect, layout.terminals).map((box) => box.label)) : null;
  }, [view, layout]);

  const panRef = useRef<{ x: number; y: number } | null>(null);
  useMapFingers(svgRef, setView, 120, layout.fit.w * 4);
  useWholePicture(svgRef, layout.fit);
  const [panning, setPanning] = useState(false);

  const highlight: Highlight | null = useMemo(() => {
    if (hoverNode !== null) {
      const edges = new Set<string>();
      const nodes = new Set<number>([hoverNode]);
      for (const edge of layout.edges) {
        if (edge.source === hoverNode || edge.target === hoverNode) {
          edges.add(edge.key);
          nodes.add(edge.source);
          nodes.add(edge.target);
        }
      }
      return { edges, nodes };
    }
    if (pickedShown?.kind === "node") {
      const edges = new Set<string>();
      const nodes = new Set<number>([pickedShown.id]);
      for (const edge of layout.edges) {
        if (edge.source === pickedShown.id || edge.target === pickedShown.id) {
          edges.add(edge.key);
          nodes.add(edge.source);
          nodes.add(edge.target);
        }
      }
      return { edges, nodes };
    }
    if (pickedShown?.kind === "edge") {
      return { edges: new Set([edgeKey(pickedShown.source, pickedShown.target)]), nodes: new Set([pickedShown.source, pickedShown.target]) };
    }
    return selection;
  }, [hoverNode, selection, layout, pickedShown]);

  const connected = useMemo(() => {
    const ids = new Set<number>();
    for (const edge of layout.edges) {
      if (edge.count >= threshold) {
        ids.add(edge.source);
        ids.add(edge.target);
      }
    }
    return ids;
  }, [layout, threshold]);

  // Round LM-C52: a lit step names how many of its events were theirs ("412 of 1,200" where it fits, else "412").
  const focusCount = (node: GraphLayout["nodes"][number]) => {
    if (worth) return amountShort(worth.nodes.get(node.id) ?? 0);
    const theirs = focus?.counts?.get(node.id);
    if (theirs === undefined) return numberFormat.format(node.count);
    const full = `${numberFormat.format(theirs)} of ${numberFormat.format(node.count)}`;
    return full.length * 6.4 <= node.w - 10 ? full : numberFormat.format(theirs);
  };

  const edgeClass = (key: string) => {
    if (!highlight) return "edge";
    return highlight.edges.has(key) ? "edge lit" : "edge dim";
  };

  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>Process map</h2>
        <div className="map-controls">
          {controls}
          {(hasPerformance || amount) && (
            <div className="map-mode" role="group" aria-label="Map metric">
              <button
                className={mode === "frequency" ? "mode-btn active" : "mode-btn"}
                onClick={() => setMode("frequency")}
                aria-pressed={mode === "frequency"}
              >
                Frequency
              </button>
              {hasPerformance && <button
                className={mode === "performance" ? "mode-btn active" : "mode-btn"}
                onClick={() => setMode("performance")}
                aria-pressed={mode === "performance"}
              >
                Performance
              </button>}
              {amount && <button
                className={mode === "amount" ? "mode-btn active" : "mode-btn"}
                onClick={() => setMode("amount")}
                aria-pressed={mode === "amount"}
                title="What the cases on each path are worth, in place of how many they are"
              >
                Amounts
              </button>}
            </div>
          )}
          {showTime && shownCaseDuration && (
            <span className="map-stat" title={`Median / mean case throughput time${working?.measure ? ", in working hours" : ""}${working?.startCaseDuration ? ", from each case's first step start to its last event" : ""}`}>
              cases take {timeInWords(shownCaseDuration.median)} typically,{" "}
              {timeInWords(shownCaseDuration.mean)} on average
            </span>
          )}
          {showTime && !working?.measure && (caseArrival?.count ?? 0) > 0 && caseArrival && (
            <span
              className="map-stat"
              title="Mean gap between consecutive case starts (case arrival rate)"
            >
              a new case every {longDuration(caseArrival.mean)}
            </span>
          )}
          {heat && (
            <span className="map-heat-legend" title="Edge colour: mean wait between the two steps, ranked over the edges shown">
              wait <span className="map-heat-scale" aria-hidden="true">{[0, 1, 2, 3, 4].map((bucket) => <i key={bucket} className={`heat-${bucket}`} />)}</span> short → long
              {!layout.showLabels && ` · times on the ${HEAT_LABELS} steps with the most waiting`}
            </span>
          )}
          {activities && <label className="threshold" title="Only the most frequent activities; cases pass straight through the hidden ones">
            <span className="threshold-label">activities</span>
            <input
              type="range"
              min={0}
              max={100}
              value={activities.percent}
              aria-label="Activity detail"
              onChange={(event) => activities.onChange(Number(event.target.value))}
            />
            <span className="threshold-value">{activities.shown} of {activities.total}</span>
          </label>}
          {paths ? <label className="threshold" title="Each activity keeps its busiest way in and out; the slider adds the other arrows, those most cases take first">
            <span className="threshold-label">arrows</span>
            <input
              type="range"
              min={0}
              max={100}
              value={paths.percent}
              aria-label="Path detail"
              onChange={(event) => paths.onChange(Number(event.target.value))}
            />
            <span className="threshold-value">{paths.percent}% · {paths.shown} of {paths.total}</span>
          </label> : <label className="threshold">
            <span className="threshold-label">arrows ≥</span>
            <input
              type="range"
              min={1}
              max={maxEdgeCount}
              value={threshold}
              onChange={(event) => onThresholdChange(Number(event.target.value))}
            />
            <span className="threshold-value">{threshold}</span>
          </label>}
          {onTurn && <div className="map-mode" role="group" aria-label="Direction of the map" data-export-ignore>{([[false, "↓", "From top to bottom"], [true, "→", "From left to right"]] as const).map(([across, sign, words]) =>
            <button key={sign} type="button" className={across === Boolean(layout.across) ? "mode-btn active" : "mode-btn"} aria-pressed={across === Boolean(layout.across)} aria-label={words} title={words} onClick={() => onTurn(across, svgRef.current?.clientWidth ?? 0)}>{sign}</button>)}</div>}
          <button className="btn-ghost" onClick={() => setView(layout.fit)}>
            Fit
          </button>
        </div>
      </div>
      {showTime && working && <div className="map-working">{working.control}{working.note && <span className="map-stat">{working.note}</span>}</div>}
      {mode === "amount" && amount && <div className="map-working">{amount.control}{amount.note && <span className="map-stat" role="status">{amount.note}</span>}</div>}
      {aside}
      {focus?.note}
      {focus?.note && worth && <p className="map-focus-aside">The amounts are those of all cases; the lit numbers in Frequency count theirs only.</p>}
      {focus?.note && showTime && waits && <p className="map-focus-aside">The waits on the paths are those of all cases, in working hours; the lit numbers in Frequency count theirs only.</p>}
      <div className="map-wrap">
        <svg
          ref={svgRef}
          className={panning ? "panning" : undefined}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          role="group"
          aria-label="Directly-follows graph"
          onPointerDown={(event) => {
            // What is under the pointer is picked if it is released without dragging.
            const hit = pickable ? (event.target as Element).closest?.("[data-node],[data-edge]") : null;
            const node = hit?.getAttribute("data-node"), edge = hit?.getAttribute("data-edge");
            downRef.current = {
              x: event.clientX, y: event.clientY,
              target: node != null ? { kind: "node", id: Number(node) }
                : edge != null ? { kind: "edge", source: Number(edge.split(">")[0]), target: Number(edge.split(">")[1]) } : null,
            };
            if (event.pointerType === "touch") return; // one finger scrolls the page (map-fingers.ts)
            panRef.current = { x: event.clientX, y: event.clientY };
            setPanning(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const pan = panRef.current;
            if (!pan) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setView(panViewBox(view, rect, event.clientX - pan.x, event.clientY - pan.y));
            panRef.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => {
            const down = downRef.current;
            downRef.current = null;
            if (pickable && down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4) setPicked(down.target);
            panRef.current = null;
            setPanning(false);
          }}
          onPointerCancel={() => {
            panRef.current = null;
            setPanning(false);
          }}
          onDoubleClick={() => setView(layout.fit)}
        >
          <g>
            {layout.edges.map((edge) =>
              edge.count >= threshold ? (
                <g className={`${edgeClass(edge.key)}${heat ? ` heat-${heat.get(edge.key)?.bucket ?? -1}` : ""}`} key={edge.key} data-edge={pickable ? edge.key : undefined}>
                  {pickable && <path className="edge-hit" d={edge.path} />}
                  <path
                    className="edge-path"
                    d={edge.path}
                    strokeWidth={(worth ? 1 + 4.5 * Math.sqrt(worthShare(edge)) : edge.width).toFixed(2)}
                    strokeOpacity={(worth ? 0.3 + 0.65 * worthShare(edge) : edge.opacity).toFixed(3)}
                  />
                  <polygon className="edge-head" points={edge.headPoints} />
                  {labelShown(edge) && (
                    <text
                      className="edge-label"
                      x={labelSpots.get(edge.key)?.x ?? edge.label.x}
                      y={(labelSpots.get(edge.key)?.y ?? edge.label.y) + 3}
                    >
                      {labelText(edge)}
                    </text>
                  )}
                </g>
              ) : null,
            )}
          </g>
          <g>
            {layout.nodes.map((node) => {
              const dimmed =
                (highlight !== null && !highlight.nodes.has(node.id)) ||
                !connected.has(node.id);
              return (
                <g
                  className={`${dimmed ? "node dim" : "node"}${pickedShown?.kind === "node" && pickedShown.id === node.id ? " picked" : ""}`}
                  key={node.id}
                  data-node={pickable ? node.id : undefined}
                  tabIndex={pickable ? 0 : undefined}
                  role={pickable ? "button" : undefined}
                  aria-label={pickable ? `${node.name}, ${figures?.get(node.id)?.text ?? `${numberFormat.format(node.count)} events`}: show details` : undefined}
                  onKeyDown={pickable ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setPicked({ kind: "node", id: node.id }); } } : undefined}
                  onMouseEnter={() => setHoverNode(node.id)}
                  onMouseLeave={() => setHoverNode(null)}
                >
                  <rect
                    className="node-box"
                    x={node.x - node.w / 2}
                    y={node.y - node.h / 2}
                    width={node.w}
                    height={node.h}
                    rx={3}
                  />
                  {figures && <rect x={node.x - node.w / 2} y={node.y - node.h / 2} width={5} height={node.h} rx={2} style={{ fill: figures.get(node.id)?.color }} />}
                  <NodeName node={node} figure={figures?.get(node.id)?.text ?? focusCount(node)} />
                </g>
              );
            })}
            {layout.terminals.map((terminal) => (
              <g className="terminal" key={terminal.id}>
                <rect
                  className={terminal.label === "START" ? "terminal-box start" : "terminal-box"}
                  x={terminal.x - terminal.w / 2}
                  y={terminal.y - terminal.h / 2}
                  width={terminal.w}
                  height={terminal.h}
                  rx={terminal.h / 2}
                />
                <text
                  className="terminal-label"
                  x={terminal.x + 1.5}
                  y={terminal.y + 3.5}
                  textAnchor="middle"
                >
                  {terminal.label}
                </text>
              </g>
            ))}
          </g>
        </svg>
        <div className="map-hint">
          {activities?.leftOff && <span className="map-hidden">{activities.leftOff.text} {activities.leftOff.all && <button type="button" onClick={() => activities.onChange(100)}>Show them</button>}</span>}
          {hidden && <span className="map-hidden">{hidden} <button type="button" onClick={() => setView(layout.fit)}>Show the whole map</button></span>}
          <MapHint mouse={pickable ? `click ${thing} or an arrow for details` : undefined} finger={pickable ? `tap ${thing} or an arrow for details` : undefined} />
        </div>
        {card && pickedShown && card(pickedShown, () => setPicked(null))}
        {details && pickedShown && <DetailsCard picked={pickedShown} source={waits ? {...details, path: (from, to) => {
          const info = details.path(from, to), wait = waits.get(edgeKey(from, to));
          const {wait: _calendar, ...rest} = info;
          return from === START || to === END || !wait ? rest : {...rest, wait};
        }} : details} format={timeInWords} workingDayHours={waits && working?.measure ? working.dayHours : undefined} measure={waits && working ? working.measure : undefined}
          amount={mode === "amount" ? amount : undefined}
          starts={waits && working?.starts ? { source: working.starts } : undefined} onClose={() => setPicked(null)} />}
      </div>
    </section>
  );
}

/** The steps and paths a variant takes. Round LM-C259: `ends`: the variant as listed, where its way over the map is another; what a case begins and ends with goes by it. */
export function variantHighlight(steps: number[], ends: readonly number[] = steps): Highlight {
  const edges = new Set<string>();
  // The empty variant (cases without events) runs straight from start to end.
  if (steps.length === 0) {
    edges.add(edgeKey(START, END));
    return { edges, nodes: new Set<number>() };
  }
  edges.add(edgeKey(START, ends[0]));
  for (let i = 1; i < steps.length; ++i) {
    edges.add(edgeKey(steps[i - 1], steps[i]));
  }
  edges.add(edgeKey(ends[ends.length - 1], END));
  return { edges, nodes: new Set(steps) };
}
