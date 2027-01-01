// The figures of Work over time as a sheet and as CSV. Round SQ: apart from the chart, as a helper thread that works out a report (each-process.ts) draws nothing.
import { amountCell } from "./case-amounts";
import type { WorthOverTime } from "./case-worth";
import { UTC_CLOCK, withCaption, type LogClock } from "./log-clock";
import type { SheetTable } from "./sheet-export";
import { isShortPeriod, WORK_SPLIT_NONE, workLabel, type WorkOverTime, type WorkSplit } from "./work-over-time";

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
