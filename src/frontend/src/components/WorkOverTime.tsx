import { useEffect, useMemo, useRef, useState } from "react";
import { type MineraExport, numberFormat, type Trace } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { csvBlob } from "../download";
import { downloadQueryBlob } from "../log-query";
import { exportBaseName } from "../log-csv";
import { daysOffByPeriod, goingOnText, isShortPeriod, periodCount, periodsText, periodRange, periodRangeCounts, periodRangeLabel, WORK_PERIODS, WORK_SPLIT_NONE, withStillOpen, workLabel, workOverTimeSlices, workSplitSlices, workTicks, type WorkOverTime, type WorkPeriod, type WorkSplit, type WorkSplitBy } from "../work-over-time";
import { isMadeUp } from "../made-up-day";
import { noProcess } from "../booked-hours";
import { logCasesSlices } from "../over-time";
import { dottedColorColumns } from "../dotted-chart";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";
import type { BreakdownFilterRequest } from "../attribute-breakdown";
import { known, SLICED_EVENTS, type Slices } from "../slices";
import { FarDatesLine, useNearDates } from "./FarDatesNote";
import { LookalikeStepsNote } from "./StepRenameFields";
import type { LookalikeSteps } from "../step-names";
import { amountCell, amountShort, amountsOfLogSlices, amountText } from "../case-amounts";
import { worthOverTime, type WorthOverTime } from "../case-worth";
import { AmountSelect, useChosenAmount } from "./AmountSelect";
import { TableExport } from "./TableExport";
import { useSliced, useSlicedKept } from "./useSliced";
import { daysOffWords } from "../work-calendar";
import { useWorkCalendar } from "../working-hours";
import type { SheetTable } from "../sheet-export";
import { dataClock, UTC_CLOCK, wallInputWithOffset, withCaption, type LogClock } from "../log-clock";
import type { TimeFilterMode } from "../api";

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;
const WIDTH = 1000, LEFT = 56, RIGHT = 10, TOP = 8, HEIGHT = 100, AXIS = 22, LETTER = 7.4;

export function workOverTimeCsv(work: WorkOverTime, clock: LogClock = UTC_CLOCK, split?: WorkSplitColumns | null, worth?: WorthColumns | null): string {
  // Round LM-C100: hours and minutes with their time ("2025-03-04 08:00").
  const day = (time: number) => new Date(time).toISOString().slice(0, isShortPeriod(work.period) ? 16 : 10).replace("T", " ");
  const quote = (text: string) => /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  const extra = [...(worth ? worthHeaders(worth) : []), ...(split ? splitHeaders(split) : []), ...(split && worth ? splitWorthHeaders(split, worth) : [])].map((header) => `,${quote(header)}`).join("");
  return `${withCaption(`${work.period} starting`, clock)},events,cases in progress,cases started,cases finished,cases open at the end${extra}\n` +
    work.buckets.map((bucket, i) => `${day(bucket.start)},${bucket.events},${bucket.open},${bucket.started},${bucket.finished},${bucket.open - bucket.finished}${[...(worth ? worthCells(worth, i) : []), ...(split ? splitCells(split, i) : []), ...(split && worth ? splitWorthCells(split, worth, i) : [])].map((n) => `,${n}`).join("")}`).join("\n") + "\n";
}

/** Round LM-C49: a split and the column it splits by, for the downloads ("Events · Team West"). */
export interface WorkSplitColumns { split: WorkSplit; label: string; }

/** Round LM-C95: what the cases of each period are worth, for the downloads. */
export interface WorthColumns { worth: WorthOverTime; label: string; }
const worthHeaders = ({ label }: WorthColumns) => [`${label} of the cases started`, `${label} of the cases finished`, `${label} of the cases in progress`, `${label} of the cases open at the end`];
const worthCells = ({ worth: { started, finished, open } }: WorthColumns, i: number) => [started[i], finished[i], open[i], left(open[i], finished[i])].map(amountCell);
/** What stays in progress once those finished are gone; adding and taking away leaves 0.0000000003 where nothing does. */
const left = (open: number, finished: number) => Math.abs(open - finished) < 1e-9 * Math.max(Math.abs(open), Math.abs(finished)) ? 0 : open - finished;
/** With a split as well, each part's amounts ("Amount of the cases started · Team West"). */
const splitWorthHeaders = (split: WorkSplitColumns, { worth, label }: WorthColumns) => worth.parts
  ? ["started", "in progress"].flatMap((which) => splitNames(split).map((name) => `${label} of the cases ${which} · ${name}`)) : [];
const splitWorthCells = ({ split: { parts } }: WorkSplitColumns, { worth }: WorthColumns, i: number) => worth.parts
  ? [worth.parts.started, worth.parts.open].flatMap((cells) => Array.from({ length: parts }, (_, part) => amountCell(cells[i * parts + part]))) : [];

/** A part's name: the value, "no Team" for events without one, "4 other values". */
export function splitPartName(split: WorkSplit, part: number, column: string): string {
  if (part >= split.labels.length) return `${split.others} other ${split.others === 1 ? "value" : "values"}`;
  const label = split.labels[part];
  return label === WORK_SPLIT_NONE ? `no ${column}` : label;
}

const splitNames = ({ split, label }: WorkSplitColumns) => Array.from({ length: split.parts }, (_, part) => `${label} ${splitPartName(split, part, label)}`);

function splitHeaders(columns: WorkSplitColumns): string[] {
  const { split } = columns, names = splitNames(columns);
  return [...names.map((name) => `Events · ${name}`), ...(split.open ? names.map((name) => `Cases in progress · ${name}`) : [])];
}

function splitCells({ split }: WorkSplitColumns, bucket: number): number[] {
  const cells: number[] = [];
  for (let part = 0; part < split.parts; part++) cells.push(split.events[bucket * split.parts + part]);
  if (split.open) for (let part = 0; part < split.parts; part++) cells.push(split.open[bucket * split.parts + part]);
  return cells;
}

/**
 * Round LM-C14: the figures per period as a sheet (Copy / Excel): the period
 * by name and by its first day, then events, cases in progress, started and
 * finished, so a monthly report needs no retyping.
 */
export function workOverTimeTable(work: WorkOverTime, clock: LogClock = UTC_CLOCK, split?: WorkSplitColumns | null, worth?: WorthColumns | null): SheetTable {
  const per = work.period[0].toUpperCase() + work.period.slice(1);
  return {
    name: `Work per ${work.period}`,
    columns: [
      { header: per }, { header: withCaption(isShortPeriod(work.period) ? "Starts" : "First day", clock), kind: "date" },
      { header: "Events", kind: "count" }, { header: "Cases in progress", kind: "count" },
      { header: "Cases started", kind: "count" }, { header: "Cases finished", kind: "count" },
      // Round LM-C16: the backlog a monthly report quotes: cases still open when the period ends.
      { header: "Cases open at the end", kind: "count" },
      ...(worth ? worthHeaders(worth).map((header) => ({ header })) : []),
      // Round LM-C49: split by a column, each part's events (and cases in progress) per period.
      ...(split ? splitHeaders(split).map((header) => ({ header, kind: "count" as const })) : []),
      ...(split && worth ? splitWorthHeaders(split, worth).map((header) => ({ header })) : []),
    ],
    rows: work.buckets.map((bucket, i) => [workLabel(work, bucket.start), { date: bucket.start }, bucket.events, bucket.open, bucket.started, bucket.finished, bucket.open - bucket.finished, ...(worth ? worthCells(worth, i) : []), ...(split ? splitCells(split, i) : []), ...(split && worth ? splitWorthCells(split, worth, i) : [])]),
  };
}

/** Round LM-C14: more periods than this would draw bars thinner than a pixel. */
const MOST_PERIODS = 2_000;

/** One of the two small charts: bars (events) or a filled line (cases in progress), on a shared time axis. */
function Strip({ work, value, kind, label, hover, onHover, selected, onPick, stack, color, off, format = (value) => numberFormat.format(value), tick = format }: {
  /** Round LM-C95: how the figures are written (amounts are no whole numbers). */
  format?: (value: number) => string;
  /** The same on the axis, where long amounts have no room. */
  tick?: (value: number) => string;
  work: WorkOverTime; value: (index: number) => number; kind: "bars" | "area"; label: string;
  /** Round LM-C49: the period's value in parts (split by a column), stacked from the bottom; `value` is their sum. */
  stack?: { parts: number; value: (index: number, part: number) => number; color: (part: number) => string };
  /** Round LM-C49: one picked part's colour (the bars or line drawn in it). */
  color?: string;
  /** Round LM-C132: days nobody worked, shaded. */
  off?: ReadonlyMap<number, string[]>;
  hover: number | null; onHover: (index: number | null) => void;
  /** Round LM-C5: the periods picked for a time frame (first and last index), and how a press or a drag picks them. */
  selected?: readonly [number, number] | null; onPick?: (index: number, phase: "down" | "over" | "tap") => void;
}) {
  const count = work.buckets.length, finger = useRef(false);
  const step = (WIDTH - LEFT - RIGHT) / count;
  // Round LM-C96: more going out than coming in ends below nothing; of a split period, the parts of each sign from nothing on.
  const reach = (i: number, sign: 1 | -1) => { let sum = 0; for (let p = 0; p < (stack?.parts ?? 0); p++) sum += Math.max(0, sign * stack!.value(i, p)); return sum; };
  const most = Math.max(1, ...work.buckets.map((_, i) => stack && kind === "bars" ? reach(i, 1) : value(i)));
  const least = Math.min(0, ...work.buckets.map((_, i) => stack && kind === "bars" ? -reach(i, -1) : value(i)));
  const y = (v: number) => TOP + (most - v) / (most - least) * (HEIGHT - TOP);
  const x = (i: number) => LEFT + i * step;
  const gap = step >= 6 ? 2 : step >= 3 ? 1 : 0;
  const line = work.buckets.map((_, i) => `${i ? "L" : "M"}${(x(i) + step / 2).toFixed(1)},${y(value(i)).toFixed(1)}`).join(" ");
  // Round LM-C49: stacked parts: each part's top edge is the sum of the parts up to it.
  const below = (i: number, part: number, sign = 1) => { let sum = 0; for (let p = 0; p < part; p++) { const n = stack!.value(i, p); if (n * sign > 0) sum += n; } return sum; };
  // Areas below nothing cannot stand on each other: the sum alone is drawn then.
  const layers = stack && kind === "area" && least === 0 ? Array.from({ length: stack.parts }, (_, part) => {
    const top = work.buckets.map((_, i) => `${(x(i) + step / 2).toFixed(1)},${y(below(i, part) + stack.value(i, part)).toFixed(1)}`);
    const bottom = work.buckets.map((_, i) => `${(x(i) + step / 2).toFixed(1)},${y(below(i, part)).toFixed(1)}`).reverse();
    return `M${top.join(" L")} L${bottom.join(" L")} Z`;
  }) : null;
  const tint = color ? { fill: color } : undefined;
  const ticks = useMemo(() => workTicks(work, 9), [work]), ends = [workLabel(work, work.buckets[0].start), workLabel(work, work.buckets[count - 1].start)];
  return (
    <svg className="work-strip" viewBox={`0 0 ${WIDTH} ${HEIGHT + AXIS}`} role="img" aria-label={label} onMouseLeave={() => onHover(null)}>
      {off && work.period === "day" && [...off.keys()].map((i) => <rect key={i} className="work-day-off" x={x(i)} y={TOP / 2} width={step} height={y(least) - TOP / 2} />)}
      {selected && <rect className="work-selection" x={x(Math.min(...selected))} y={TOP / 2}
        width={(Math.abs(selected[1] - selected[0]) + 1) * step} height={y(least) - TOP / 2} />}
      <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(0)} y2={y(0)} className="work-axis" />
      <text x={LEFT - 8} y={y(most) + 4} textAnchor="end" className="work-tick">{tick(most)}</text>
      {(least === 0 || y(0) - y(most) > 12) && (least === 0 || y(least) - y(0) > 12) && <text x={LEFT - 8} y={y(0) + 4} textAnchor="end" className="work-tick">0</text>}
      {least < 0 && <text x={LEFT - 8} y={y(least) + 4} textAnchor="end" className="work-tick">{tick(least)}</text>}
      {kind === "bars" && stack
        ? work.buckets.map((_, i) => (value(i) !== 0 || reach(i, 1) > 0) && (
            <g key={i} className={hover === i ? "work-stack work-bar-on" : "work-stack"}>
              {Array.from({ length: stack.parts }, (_, part) => {
                const n = stack.value(i, part);
                if (!n) return null;
                const base = below(i, part, Math.sign(n));
                return <rect key={part} x={x(i) + gap / 2} y={y(Math.max(base, base + n))} width={Math.max(0.5, step - gap)} height={Math.abs(y(base) - y(base + n))} style={{ fill: stack.color(part) }} />;
              })}
            </g>))
        : kind === "bars"
        ? work.buckets.map((_, i) => value(i) !== 0 && !Number.isNaN(value(i)) && (
            <rect key={i} x={x(i) + gap / 2} y={y(Math.max(0, value(i)))} width={Math.max(0.5, step - gap)} height={Math.abs(y(0) - y(value(i)))}
              className={hover === i ? "work-bar work-bar-on" : "work-bar"} style={tint} />))
        : layers
        ? <>
            {layers.map((d, part) => <path key={part} d={d} className="work-layer" style={{ fill: stack!.color(part) }} />)}
            {hover !== null && <circle className="work-dot" cx={x(hover) + step / 2} cy={y(value(hover))} r={4} />}
          </>
        : <>
            <path className="work-area" d={`${line} L${(x(count - 1) + step / 2).toFixed(1)},${y(0)} L${(x(0) + step / 2).toFixed(1)},${y(0)} Z`} style={tint} />
            <path className="work-line" d={line} style={color ? { stroke: color } : undefined} />
            {hover !== null && <circle className="work-dot" cx={x(hover) + step / 2} cy={y(value(hover))} r={4} style={tint} />}
          </>}
      {hover !== null && <line className="work-cursor" x1={x(hover) + step / 2} x2={x(hover) + step / 2} y1={TOP} y2={y(least)} />}
      {/* Hit targets: the whole column of each period, wider than its bar. */}
      {work.buckets.map((bucket, i) => (
        <rect key={i} x={x(i)} y={0} width={step} height={HEIGHT} className={onPick ? "work-hit work-hit-pick" : "work-hit"}
          onMouseEnter={() => { onHover(i); if (!finger.current) onPick?.(i, "over"); }}
          // Round LM-C351: a finger that comes down here mostly scrolls the page: only its tap picks.
          onPointerDown={onPick ? (event) => { finger.current = event.pointerType === "touch"; if (finger.current) return; event.preventDefault(); onPick(i, "down"); } : undefined}
          onClick={onPick ? () => { if (finger.current) onPick(i, "tap"); } : undefined}>
          <title>{`${workLabel(work, bucket.start)}: ${format(value(i))} ${label.charAt(0).toLowerCase()}${label.slice(1)}${onPick ? " (press and drag to pick a time frame)" : ""}`}</title>
        </rect>
      ))}
      {/* Round LM-C100: round times between the first and the last period, where their words have room. */}
      {ticks.map(({ index, label: words }) => {
        const middle = x(index) + step / 2, half = words.length * LETTER / 2 + 10;
        return <g key={index}><line className="work-axis" x1={middle} x2={middle} y1={HEIGHT} y2={HEIGHT + 4} />
          {middle - half > LEFT + ends[0].length * LETTER && middle + half < WIDTH - RIGHT - (count > 1 ? ends[1].length * LETTER : 0) && <text x={middle} y={HEIGHT + AXIS - 4} textAnchor="middle" className="work-tick">{words}</text>}</g>;
      })}
      <text x={LEFT} y={HEIGHT + AXIS - 4} className="work-tick">{ends[0]}</text>
      {count > 1 && <text x={WIDTH - RIGHT} y={HEIGHT + AXIS - 4} textAnchor="end" className="work-tick">{ends[1]}</text>}
    </svg>
  );
}

/**
 * Round LM-C5: the picked periods in words, what they hold, and the two
 * ways to keep them (the Filters panel's "cases touching it" and "events in
 * the window").
 */
function PeriodPick({ work, selected, clock, per, busy, onKeep, onClear }: {
  work: WorkOverTime; selected: readonly [number, number]; clock: LogClock; per: string; busy: boolean;
  onKeep: (from: string, to: string, mode: TimeFilterMode) => void; onClear: () => void;
}) {
  const [low, high] = [Math.min(...selected), Math.max(...selected)];
  const counts = periodRangeCounts(work, low, high);
  const range = periodRange(work, low, high);
  const from = wallInputWithOffset(clock, range.from), to = wallInputWithOffset(clock, range.to);
  const periods = high - low + 1;
  const these = periods === 1 ? per === "10 minutes" ? "these 10 minutes" : `this ${per}` : `these ${periodsText(periods, work.period)}`;
  return (
    <div className="work-pick" role="region" aria-label="Picked time frame">
      <p>
        <strong>{periodRangeLabel(work, low, high)}</strong>: {counted(counts.events, "event")}, {counted(counts.touching, "case")} active
        {counts.inside !== counts.touching ? <> ({numberFormat.format(counts.inside)} of them started and finished in {these})</> : null}.
      </p>
      <div className="query-actions">
        <button className="btn-open" disabled={busy || counts.touching === 0} onClick={() => onKeep(from, to, "traces_intersecting")}
          title="Keep every case with an event in this time frame, with all its events">Keep the {numberFormat.format(counts.touching)} cases active in {these}</button>
        {counts.started > 0 && counts.started !== counts.touching && (
          <button className="btn-ghost" disabled={busy} onClick={() => onKeep(from, to, "traces_starting")}
            title="Keep the cases whose first event lies in this time frame, with all their events, however long they ran">Keep the {numberFormat.format(counts.started)} cases started in {these}</button>
        )}
        <button className="btn-ghost" disabled={busy || counts.events === 0} onClick={() => onKeep(from, to, "events")}
          title="Keep only the events in this time frame (cases are cut at its edges)">Keep only the events in {these}</button>
        <button className="btn-ghost" onClick={onClear}>Clear</button>
      </div>
    </div>
  );
}

/**
 * Round LM-C2: how busy the process was over time. Events per day, week or
 * month and the cases in progress in each, the first figures an analyst
 * checks for seasons, backlogs, and a log cut off at either end.
 */
const OTHER_COLOR = "#9a9a9a";
const splitColor = (split: WorkSplit, part: number) => part < split.labels.length ? OBJECT_TYPE_COLORS[part] : OTHER_COLOR;
const splitId = (by: WorkSplitBy) => by.kind === "step" || by.kind === "resource" ? by.kind : `${by.kind}\u0000${by.key}`;

/**
 * Round LM-C50: a split asked for from Cases by attribute: the column, and the value to show alone (numbered, so asking
 * again applies it again). Round LM-C52: "resource" splits by resource (key unused), asked for from the Resources view.
 */
export interface WorkSplitRequest { level: "case" | "event" | "resource"; key: string; value?: string; serial: number; }

/** Round LM-C280: which cases still go on when the log ends; null for a time sheet's projects (booked-hours.ts). */
function* statesSlices(traces: readonly Trace[], names: readonly string[], logEnd: number | null): Slices<Uint8Array | null> {
  return noProcess(traces) ? null : (yield* logCasesSlices(traces, names, logEnd)).running;
}

export function WorkOverTimeView({ data, onKeep, onFilter, onKeepResource, onMergeSteps, onMergeResources, onMergeValues, busy = false, splitRequest = null, logSpan = null }: {
  data: MineraExport;
  /** Round LM-C280: when the log as opened begins and ends, for a filtered part of it. */
  logSpan?: readonly [number, number] | null;
  /** Round LM-C50: split by a column (and show one of its values alone), asked for from Cases by attribute. */
  splitRequest?: WorkSplitRequest | null;
  /** Round LM-C49: merge the split's steps, resources or values written in more than one way ("nord", "Nord"). */
  onMergeSteps?: (groups: LookalikeSteps[]) => void;
  onMergeResources?: (groups: LookalikeSteps[]) => void;
  onMergeValues?: (key: string, groups: LookalikeSteps[]) => void;
  /** Round LM-C49: keep or leave out the cases of a picked part of the split (a step or an attribute's value). */
  onFilter?: (request: BreakdownFilterRequest) => void;
  /** Round LM-C49: keep or leave out the cases a resource worked on. */
  onKeepResource?: (name: string, keep: boolean) => void;
  /**
   * Round LM-C5: filter the log to the picked periods, as the Filters panel's
   * time frame (From/To on the log's clock, with its offset) and what it keeps.
   */
  onKeep?: (from: string, to: string, mode: TimeFilterMode) => void;
  busy?: boolean;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  // Round LM-C14: the reader picks days, weeks, months or quarters (null: the one that reads best).
  const [chosen, setChosen] = useState<WorkPeriod | null>(null);
  const near = useNearDates(traces), { within } = near;
  // Round MM: a big log is counted in slices; other periods keep the last bars on show until they are ready.
  const small = !(data.event_count >= SLICED_EVENTS);
  const counting = useSliced(function* () { return { work: yield* workOverTimeSlices(traces, undefined, clock, within) }; }, [traces, clock, within], small), auto = counting?.work ?? null;
  // Round LM-C100: a log of dates has no hours, one of whole hours no minutes.
  const told = (period: WorkPeriod) => !auto || WORK_PERIODS.indexOf(period) >= WORK_PERIODS.indexOf(auto.finest);
  const fits = (period: WorkPeriod) => told(period) && (!auto || periodCount(auto.first, auto.last, period) <= MOST_PERIODS);
  const { daysOff } = useWorkCalendar();
  const pickedPeriod = chosen && chosen !== auto?.period && fits(chosen) ? chosen : null;
  const other = useSlicedKept(function* () { return { work: pickedPeriod ? yield* workOverTimeSlices(traces, pickedPeriod, clock, within) : null }; }, [traces, clock, pickedPeriod, within], [traces, clock, within], small)?.work ?? null;
  // Round LM-C280: cases still open when the log ends are in progress until then, not up to their last event.
  const states = useSliced(() => load.status === "ready" ? statesSlices(traces, data.activities.map((activity) => activity.name), logSpan?.[1] ?? null) : known(null), [load.status, traces, data, logSpan?.[1]], small);
  const bars = other ?? auto, work = useMemo(() => bars && states ? withStillOpen(bars, states) : bars, [bars, states]);
  // Round LM-C49: split by a column (the dotted chart's "Colour by" columns): "" = not split.
  const columns = useMemo(() => dottedColorColumns(traces), [traces]);
  const [splitBy, setSplitByState] = useState("");
  // Round LM-C52: a value asked for that is not among the eight shown (one person of forty) takes the eighth place.
  const [pinned, setPinned] = useState<string | undefined>(undefined);
  const setSplitBy = (id: string) => { setSplitByState(id); setPinned(undefined); };
  const column = columns.find((entry) => splitId(entry.by) === splitBy) ?? null;
  const activityNames = useMemo(() => data.activities.map((activity) => activity.name), [data]);
  // Round MM: a big log is split in slices (the bars stay unsplit for that moment).
  const split = useSliced(() => work && column ? workSplitSlices(traces, work, column.by, activityNames, clock, pinned, within) : known(null), [traces, work, column, activityNames, clock, pinned, within], small);
  // Round LM-C95: what the cases that started in each period, and those in progress in it, are worth.
  const amounts = useSliced(() => load.status === "ready" ? amountsOfLogSlices(traces, activityNames) : known(null), [load.status, traces, activityNames], small), amount = useChosenAmount(amounts);
  const worth = useMemo(() => work && amount ? worthOverTime(work, amount.values, split) : null, [work, amount?.values, split]);
  const off = useMemo(() => work ? daysOffByPeriod(work, daysOff) : undefined, [work, daysOff]);
  const [focus, setFocus] = useState<number | null>(null);
  // Round LM-C50: the value a split asked for from Cases by attribute shows alone once the split is drawn.
  const wantFocus = useRef<string | null>(null);
  useEffect(() => {
    const wanted = wantFocus.current;
    if (wanted !== null && split) {
      wantFocus.current = null;
      const index = split.labels.indexOf(wanted);
      setFocus(index >= 0 ? index : null);
      return;
    }
    setFocus(null);
  }, [split]);
  const appliedSplit = useRef<number | null>(null);
  useEffect(() => {
    if (!splitRequest || !columns.length || appliedSplit.current === splitRequest.serial) return;
    appliedSplit.current = splitRequest.serial;
    const asked = splitRequest.level === "resource" ? columns.find((entry) => entry.by.kind === "resource")
      : columns.find((entry) => (entry.by.kind === "case" || entry.by.kind === "event") && entry.by.kind === splitRequest.level && entry.by.key === splitRequest.key)
      // A column held by cases and events alike is offered once, as the case's.
      ?? columns.find((entry) => (entry.by.kind === "case" || entry.by.kind === "event") && entry.by.key === splitRequest.key);
    if (!asked) return;
    const id = splitId(asked.by);
    if (id === splitBy && split && (splitRequest.value === undefined || split.labels.includes(splitRequest.value))) {
      const index = splitRequest.value === undefined ? -1 : split.labels.indexOf(splitRequest.value);
      setFocus(index >= 0 ? index : null);
      return;
    }
    wantFocus.current = splitRequest.value ?? null;
    setSplitByState(id);
    setPinned(splitRequest.value);
  }, [splitRequest?.serial, columns]);
  const [hover, setHover] = useState<number | null>(null);
  const [selected, setSelected] = useState<readonly [number, number] | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { setSelected(null); }, [work]);
  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => { window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
  }, [dragging]);
  const pick = onKeep ? (index: number, phase: "down" | "over" | "tap") => {
    // With a finger the second tap is the other end of the time.
    if (phase === "tap") setSelected(current => !current || current[0] !== current[1] ? [index, index] : current[0] === index ? null : [current[0], index]);
    else if (phase === "down") {
      // A press on the only picked period lets it go; any other press starts a new pick there.
      setSelected(current => current && current[0] === index && current[1] === index ? null : [index, index]);
      setDragging(true);
    } else if (dragging) setSelected(current => current ? [current[0], index] : [index, index]);
  } : undefined;
  if (load.status === "ready" && !counting) {
    return (
      <section className="panel reveal work-over-time" aria-label="Work over time">
        <div className="panel-head"><h2>Work over time</h2></div>
        <p className="work-readout" role="status">Counting {counted(data.event_count, "event")}…</p>
      </section>
    );
  }
  if (load.status !== "ready" || !work) return null;
  const { buckets, period } = work;
  const busiest = buckets[work.busiest], mostOpen = buckets[work.mostOpen];
  const shown = hover !== null ? buckets[hover] : null;
  const per: string = period, aPeriod = per === "10 minutes" ? "a bar" : per === "hour" ? "an hour" : `a ${per}`, madeUp = isMadeUp(work.first, work.last);
  const columnLabel = column ? column.by.kind === "step" ? "step" : column.by.kind === "resource" ? "resource" : column.label : "";
  const fileBase = `${exportBaseName(data.dataset, false)} - work per ${per}${split ? ` by ${columnLabel}` : ""}`;
  const splitColumns = split && column ? { split, label: column.by.kind === "step" ? "Step" : column.by.kind === "resource" ? "Resource" : column.label } : null;
  // A picked part shows alone, on its own scale; otherwise the parts stack.
  const one = split && focus !== null && focus < split.parts ? focus : null;
  const eventsOf = (i: number) => one !== null ? split!.events[i * split!.parts + one] : buckets[i].events;
  const openOf = (i: number) => one !== null && split!.open ? split!.open[i * split!.parts + one] : buckets[i].open;
  const eventStack = split && one === null ? { parts: split.parts, value: (i: number, part: number) => split.events[i * split.parts + part], color: (part: number) => splitColor(split, part) } : undefined;
  const openStack = split?.open && one === null ? { parts: split.parts, value: (i: number, part: number) => split.open![i * split.parts + part], color: (part: number) => splitColor(split, part) } : undefined;
  // The amounts follow the picked part where each case has one value of the column; else they stay those of all cases.
  const worthOf = (cells: "started" | "open", i: number) => one !== null && worth?.parts ? worth.parts[cells][i * split!.parts + one] : worth![cells][i];
  const worthStack = (cells: "started" | "open") => split && worth?.parts && one === null ? { parts: split.parts, value: (i: number, part: number) => Math.max(0, worth.parts![cells][i * split.parts + part]), color: (part: number) => splitColor(split, part) } : undefined;
  const worthTint = one !== null && worth?.parts ? splitColor(split!, one) : undefined, worthPart = worthTint ? ` · ${splitPartName(split!, one!, columnLabel)}` : "";
  const worthColumns = worth && amount ? { worth, label: amount.label } : null;
  const partName = (part: number) => split ? splitPartName(split, part, columnLabel) : "";
  const partsText = (cells: Int32Array, i: number) => split ? Array.from({ length: split.parts }, (_, part) => [part, cells[i * split.parts + part]] as const)
    .filter(([, n]) => n > 0).map(([part, n]) => `${partName(part)} ${numberFormat.format(n)}`).join(" · ") : "";
  const focusLabel = split && one !== null && one < split.labels.length ? split.labels[one] : null;
  const focusTotals = split && one !== null ? split.totals[one] : null;
  const by = column?.by;
  const keepable = focusLabel !== null && focusLabel !== WORK_SPLIT_NONE && by !== undefined && (by.kind === "resource" ? !!onKeepResource : !!onFilter);
  const entryText = (label: string) => !by ? "" : by.kind === "step" ? `cases through “${label}”` : by.kind === "resource" ? `cases “${label}” worked on` : `cases with ${by.key} “${label}”`;
  const sendKeep = (keep: boolean) => {
    if (!split || one === null || focusLabel === null || !focusTotals || !by) return;
    if (by.kind === "resource") { onKeepResource?.(focusLabel, keep); return; }
    const row = { label: focusLabel, value: focusLabel, cases: focusTotals.cases, events: focusTotals.events, median: null, mean: null };
    if (by.kind === "step") onFilter?.({ key: "concept:name", level: "event", keep, row, shown: traces, valueStep: split.steps[one] });
    else onFilter?.({ key: by.key, level: by.kind, keep, row, shown: traces });
  };
  return (
    <section className="panel reveal work-over-time" aria-label="Work over time">
      <div className="panel-head">
        <h2>Work over time</h2>
        <span className="panel-meta">{withCaption(periodsText(buckets.length, period), clock, true)}</span>
      </div>
      <div className="work-periods" role="group" aria-label="Period of the bars">
        {WORK_PERIODS.filter((option) => isShortPeriod(option) ? fits(option) : !madeUp || option === "day" || option === "week").map((option) => {
          const ok = fits(option);
          return (
            <button key={option} type="button" className={option === period ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={option === period}
              disabled={!ok} onClick={() => setChosen(option)}
              title={ok ? `Count events and cases per ${option}` : `This log spans too many ${option === "10 minutes" ? option : `${option}s`} to draw (more than ${numberFormat.format(MOST_PERIODS)})`}>
              Per {option}
            </button>
          );
        })}
      </div>
      {columns.length > 1 && (
        <div className="dotted-controls">
          <label>Split by{" "}
            <select aria-label="Split by" value={column ? splitId(column.by) : ""} onChange={(event) => setSplitBy(event.target.value)}>
              <option value="">nothing</option>
              {columns.map((entry) => <option key={splitId(entry.by)} value={splitId(entry.by)}>{entry.label}{entry.values ? ` (${entry.values} values)` : ""}</option>)}
            </select>
          </label>
        </div>
      )}
      <p className="query-intro">
        Busiest {per}: <strong>{workLabel(work, busiest.start)}</strong> with {counted(busiest.events, "event")}.
        Most cases in progress in {per === "10 minutes" ? per : `one ${per}`}: <strong>{numberFormat.format(mostOpen.open)}</strong> ({workLabel(work, mostOpen.start)}).{goingOnText(work)}
      </p>
      <FarDatesLine near={near} clock={clock} />
      <h3 className="work-title">Events per {per}{one !== null ? <> · {partName(one)}</> : null}</h3>
      <Strip work={work} value={eventsOf} kind="bars" label="Events" off={off} hover={hover} onHover={setHover} selected={selected} onPick={pick} stack={eventStack} color={one !== null ? splitColor(split!, one) : undefined} />
      <h3 className="work-title">Cases in progress{one !== null && split?.open ? <> · {partName(one)}</> : null}</h3>
      <Strip work={work} value={openOf} kind="area" label="Cases in progress" off={off} hover={hover} onHover={setHover} selected={selected} onPick={pick} stack={openStack} color={one !== null && split?.open ? splitColor(split, one) : undefined} />
      <AmountSelect amounts={amounts} amount={amount} />
      {worth && amount && <>
        <h3 className="work-title">{amount.label} of the cases started per {per}{worthPart}</h3>
        <Strip work={work} value={(i) => worthOf("started", i)} kind="bars" label={`${amount.label} of the cases started`} format={amountText} tick={amountShort} off={off} hover={hover} onHover={setHover} selected={selected} onPick={pick} stack={worthStack("started")} color={worthTint} />
        <h3 className="work-title">{amount.label} of the cases in progress{worthPart}</h3>
        <Strip work={work} value={(i) => worthOf("open", i)} kind="area" label={`${amount.label} of the cases in progress`} format={amountText} tick={amountShort} off={off} hover={hover} onHover={setHover} selected={selected} onPick={pick} stack={worthStack("open")} color={worthTint} />
      </>}
      {column && !split && <p className="work-readout" role="status">Splitting by {columnLabel}…</p>}
      {split && !split.open && <p className="work-readout">Cases in progress are not split: a case's {columnLabel} changes along it.</p>}
      {split && (
        <ul className="dotted-legend work-split-legend" aria-label={`${column!.label} by colour; click one to show it alone`}>
          {Array.from({ length: split.parts }, (_, part) => (
            <li key={part}>
              <button type="button" className={focus === part ? "dotted-key on" : "dotted-key"} aria-pressed={focus === part}
                onClick={() => setFocus(focus === part ? null : part)} title={`${numberFormat.format(split.totals[part].events)} events; click to show only this part`}>
                <i style={{ background: splitColor(split, part) }} />
                {partName(part)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="work-readout" role="status">
        {shown
          ? split && hover !== null
            ? one !== null
              ? <>{workLabel(work, shown.start)}, {partName(one)}: {counted(eventsOf(hover), "event")}{split.open ? <>, {counted(openOf(hover), "case")} in progress</> : null} (of {numberFormat.format(shown.events)} events{split.open ? ` and ${numberFormat.format(shown.open)} cases` : ""}).</>
              : <>{workLabel(work, shown.start)}: {counted(shown.events, "event")} ({partsText(split.events, hover) || "none"}), {counted(shown.open, "case")} in progress{split.open && shown.open ? <> ({partsText(split.open, hover)})</> : null}.</>
            : <>{workLabel(work, shown.start)}: {counted(shown.events, "event")}, {counted(shown.open, "case")} in progress, {numberFormat.format(shown.started)} started, {numberFormat.format(shown.finished)} finished, {numberFormat.format(shown.open - shown.finished)} still open at its end.</> : null}
        {shown && worth && amount && hover !== null ? <> {amount.label}{worthPart}: {amountText(worthOf("started", hover))} started, {amountText(worthOf("open", hover))} in progress.</> : null}
        {shown && hover !== null && off?.has(hover) ? period === "day" ? " Nobody worked, as on a public holiday." : ` Nobody worked on ${daysOffWords(off.get(hover)!)}.` : null}
        {shown ? null
          : <>{period === "day" && off?.size ? "Shaded are working days on which nobody worked, as on public holidays. " : ""}<span className="with-mouse">Point at {aPeriod} to read its figures{onKeep ? <>; press and drag across {per === "10 minutes" ? "bars" : `${per}s`} to keep only that time</> : null}.</span><span className="with-finger">Tap {aPeriod} to read its figures{onKeep ? <>; tap another one to keep only the time between them</> : null}.</span></>}
      </p>
      {split && by && (
        <LookalikeStepsNote key={splitId(by)} kind={by.kind === "step" ? "step" : by.kind === "resource" ? "resource" : "value"} column={by.kind === "step" || by.kind === "resource" ? undefined : by.key}
          activities={split.values.map((value) => ({ name: value.name, count: by.kind === "step" || by.kind === "resource" ? value.events : value.cases }))}
          where="This split and the dotted chart" busy={busy}
          onMerge={by.kind === "step" ? onMergeSteps : by.kind === "resource" ? onMergeResources : onMergeValues ? (groups) => onMergeValues(by.key, groups) : undefined} />
      )}
      {split && one !== null && focusTotals && (
        <div className="dotted-focus" role="region" aria-label="Picked part">
          <p>
            <strong>{focusLabel === null ? partName(one) : by?.kind === "step" ? `“${focusLabel}”` : focusLabel === WORK_SPLIT_NONE ? `No ${columnLabel}` : `${column!.label} “${focusLabel}”`}</strong>:{" "}
            {counted(focusTotals.events, "event")} in {numberFormat.format(focusTotals.cases)} of {counted(work.cases, "case")}.
          </p>
          {keepable && (
            <div className="query-actions">
              <button className="btn-open" disabled={busy} onClick={() => sendKeep(true)} aria-label={`Keep the ${entryText(focusLabel!)}`}
                title={`Keep only the ${entryText(focusLabel!)}`}>Keep these {numberFormat.format(focusTotals.cases)} cases</button>
              <button className="btn-ghost" disabled={busy || focusTotals.cases >= work.cases} onClick={() => sendKeep(false)} aria-label={`Leave out the ${entryText(focusLabel!)}`}
                title={`Leave out the ${entryText(focusLabel!)}`}>Leave them out</button>
            </div>
          )}
        </div>
      )}
      {selected && onKeep && <PeriodPick work={work} selected={selected} clock={clock} per={per} busy={busy} onKeep={onKeep} onClear={() => setSelected(null)} />}
      <div className="query-actions">
        <TableExport tables={() => [workOverTimeTable(work, clock, splitColumns, worthColumns)]} file={fileBase} label={`the events and cases per ${per}${split ? ` by ${columnLabel}` : ""}`} />
        <button className="btn-ghost" onClick={() => downloadQueryBlob(csvBlob([workOverTimeCsv(work, clock, splitColumns, worthColumns)]), `${fileBase}.csv`)}>Download as CSV</button>
      </div>
    </section>
  );
}
