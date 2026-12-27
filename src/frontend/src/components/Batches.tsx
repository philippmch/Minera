import { useEffect, useMemo, useRef, useState } from "react";
import { batchesOf, findBatches, NO_PEOPLE } from "../batches-on-demand";
import { farDates } from "../far-dates";
import { loadedTraces, useTraces } from "../mine-traces";
import { CaseLink } from "./CaseLink";
import { useRowsShown } from "./useRowsShown";
import { type BatchDiscoveryExport, type BatchGroup, type BatchInstance, type MineraExport, numberFormat } from "../types";
import { clockText, clockZone, dataClock, UTC_CLOCK, type LogClock } from "../log-clock";

const LABELS: Record<BatchInstance["type"], string> = {
  simultaneous: "Simultaneous",
  batching_on_start: "Batching on start",
  batching_on_end: "Batching on end",
  sequential: "Sequential",
  concurrent: "Concurrent",
};

// Batch JSON stores epoch seconds; tolerate millisecond values too.
// What each kind of batch means (Martin et al., as pm4py names them).
const TYPE_HINTS: Record<BatchInstance["type"], string> = {
  simultaneous: "Every event of the batch starts and ends at the same moment.",
  batching_on_start: "Every event of the batch starts at the same moment.",
  batching_on_end: "Every event of the batch ends at the same moment.",
  sequential: "Each event starts the moment the one before it ends.",
  concurrent: "The events follow or overlap each other within the merge distance, without a shared start or end.",
};

/**
 * Round LM-C3: a "Concurrent" batch of events that take no time (a log with
 * one timestamp per event, the common case) is events done shortly after one
 * another; pm4py's name for it read as if they ran in parallel.
 */
export function batchKind(batch: BatchInstance): { label: string; hint: string } {
  const events = batch.events ?? [];
  if (batch.type === "concurrent" && events.length > 0 && events.every((event) => event.start === event.complete))
    return { label: "One after another", hint: "Moments within the merge distance of each other, done in one go (pm4py calls this a concurrent batch)." };
  return { label: LABELS[batch.type] ?? batch.type, hint: TYPE_HINTS[batch.type] ?? "" };
}

function toDate(value: number): Date | null {
  if (!Number.isFinite(value)) return null;
  const date = new Date(Math.abs(value) < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** An instant on the log's clock: "2011-04-21 12:49:47" (round LM-C3: it was always UTC). */
function instant(value: number, clock: LogClock): string {
  const date = toDate(value);
  return date ? clockText(clock, date.getTime()) : Number.isFinite(value) ? String(value) : "unknown time";
}

/**
 * A span, with the date written once when both ends fall on the same day
 * (round LM-C2), in the log's own time with its offset (" UTC" for UTC logs).
 */
export function batchSpan(start: number, complete: number, clock: LogClock = UTC_CLOCK): string {
  const from = instant(start, clock), to = instant(complete, clock);
  const end = toDate(complete), zone = end ? clockZone(clock, end.getTime()) : clock.utc && !clock.unnamed ? " UTC" : "";
  const startDate = toDate(start), startZone = startDate ? clockZone(clock, startDate.getTime()) : zone;
  if (from === to) return `${from}${zone}`;
  if (startZone !== zone) return `${from}${startZone} – ${to}${zone}`;
  if (from.length === 19 && to.length === 19 && from.slice(0, 10) === to.slice(0, 10)) return `${from} – ${to.slice(11)}${zone}`;
  return `${from} – ${to}${zone}`;
}

const groupEvents = (group: BatchGroup) => Number.isFinite(group.event_count) ? group.event_count : (group.batches ?? []).reduce((sum, batch) => sum + (batch.events ?? []).length, 0);
const activityName = (group: BatchGroup, data: MineraExport) => group.activity_label ??
  (group.activity === null ? "(custom activity)" : data.activities[group.activity]?.name ?? `Activity ${group.activity}`);

/**
 * Round LM-C66: the batches without those at a date far from all the others: every event a system filled in with
 * 9999-12-31 read as one large batch. `left` counts the batches left out.
 */
export function nearBatches(analysis: BatchDiscoveryExport, within: readonly [number, number]): { analysis: BatchDiscoveryExport; left: number } {
  let left = 0;
  const near = (value: number) => { const date = toDate(value); return date === null || (date.getTime() >= within[0] && date.getTime() <= within[1]); };
  const groups = analysis.groups.flatMap((group) => {
    const all = group.batches ?? [], batches = all.filter((batch) => near(batch.start) && near(batch.complete));
    if (batches.length === all.length) return [group];
    left += all.length - batches.length;
    return batches.length ? [{ ...group, batches, batch_count: batches.length, event_count: batches.reduce((sum, batch) => sum + (batch.events ?? []).length, 0) }] : [];
  });
  return { analysis: left ? { ...analysis, groups } : analysis, left };
}

/** Batches listed per pair before "Show all". */
export const BATCHES_SHOWN = 20;
/** Events listed of a batch before "Show all"; and those of a pair up to which each batch's are drawn before it is opened. */
const BATCH_EVENTS_SHOWN = 50, DRAWN_AT_ONCE = 1_000;

/** The events of a batch, where many on opening it: thousands of batches hold every event of a busy log. */
function BatchEvents({ events, clock }: { events: NonNullable<BatchGroup["batches"]>[number]["events"]; clock: LogClock }) {
  const rows = useRowsShown(events, BATCH_EVENTS_SHOWN, { noun: "events" });
  return <>
    <ul className="batch-evidence">
      {rows.shown.map((event, eventIndex) => (
        <li key={`${event.case_id}-${event.trace_index}-${event.event_index}-${eventIndex}`}>
          <span>case {event.case_id ? <CaseLink id={event.case_id} from="a batch" /> : "(missing case)"}</span>
          <span>{batchSpan(event.start, event.complete, clock)}</span>
        </li>
      ))}
    </ul>
    {rows.more}
  </>;
}

function BatchCard({ batch, clock, drawn }: { batch: NonNullable<BatchGroup["batches"]>[number]; clock: LogClock; drawn: boolean }) {
  const [open, setOpen] = useState(false);
  const events = batch.events ?? [];
  const cases = new Set(events.map((event) => event.case_id)).size;
  return (
    <details className="batch-card" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="batch-card-head">
        <strong title={batchKind(batch).hint}>{batchKind(batch).label}</strong>
        <span className="batch-card-meta">{events.length} event{events.length === 1 ? "" : "s"} of {cases} case{cases === 1 ? "" : "s"}</span>
        <span>{batchSpan(batch.start, batch.complete, clock)}</span>
      </summary>
      {(open || drawn) && events.length > 0 && <BatchEvents events={events} clock={clock} />}
    </details>
  );
}

function Group({ group, data, clock }: { group: BatchGroup; data: MineraExport; clock: LogClock }) {
  const activity = activityName(group, data);
  const resource = group.resource?.trim() || "(missing resource)";
  const batches = group.batches ?? [], rows = useRowsShown(batches, BATCHES_SHOWN, { noun: "batches" });
  const batchCount = Number.isFinite(group.batch_count) ? group.batch_count : batches.length;
  const eventCount = Number.isFinite(group.event_count) ? group.event_count : "—";
  return (
    <article className="batch-group">
      <div className="batch-group-head">
        <h3>{activity}</h3>
        <span className="panel-meta">{resource} · {numberFormat.format(batchCount)} batch{batchCount === 1 ? "" : "es"} · {typeof eventCount === "number" ? numberFormat.format(eventCount) : eventCount} events</span>
      </div>
      {batches.length === 0 ? (
        <p className="empty-note">No batches in this category.</p>
      ) : (
        <div className="batch-list">
          {/* One line per batch; its events fold out (a busy log has thousands of batches). */}
          {rows.shown.map((batch, index) => <BatchCard key={`${batch.type}-${index}`} batch={batch} clock={clock} drawn={groupEvents(group) <= DRAWN_AT_ONCE} />)}
          {rows.more}
        </div>
      )}
    </article>
  );
}

/** Categories shown before "Show all". */
export const BATCH_GROUPS_SHOWN = 10;

/**
 * The categories with the most batched events first, ten at a time, under a
 * line that says how much work runs in batches (round LM-C2: every category
 * was listed in the order found, with every event of every batch).
 */
function BatchGroups({ analysis, data, clock }: { analysis: BatchDiscoveryExport; data: MineraExport; clock: LogClock }) {
  const ordered = useMemo(() => analysis.groups.map((group, index) => ({ group, index }))
    .sort((a, b) => groupEvents(b.group) - groupEvents(a.group) || a.index - b.index), [analysis]);
  const rows = useRowsShown(ordered, BATCH_GROUPS_SHOWN, { noun: "pairs", text: ({ group }) => `${activityName(group, data)} ${group.resource ?? ""}` });
  const batches = analysis.groups.reduce((sum, group) => sum + (Number.isFinite(group.batch_count) ? group.batch_count : (group.batches ?? []).length), 0);
  const events = analysis.groups.reduce((sum, group) => sum + groupEvents(group), 0);
  const top = ordered[0].group;
  return (
    <>
      <p className="query-intro">
        {numberFormat.format(batches)} batch{batches === 1 ? "" : "es"} of {numberFormat.format(events)} events in {numberFormat.format(ordered.length)} step-and-person pair{ordered.length === 1 ? "" : "s"}.
        {" "}Most batched: <strong>{activityName(top, data)}</strong> by {top.resource?.trim() || "(missing resource)"} ({numberFormat.format(groupEvents(top))} events).
      </p>
      {rows.find}
      <div className="batch-groups">
        {rows.shown.map(({ group, index }) => <Group key={`${group.activity}-${group.resource}-${index}`} group={group} data={data} clock={clock} />)}
      </div>
      {ordered.length > BATCH_GROUPS_SHOWN && <div className="query-actions">{rows.more}</div>}
    </>
  );
}

/**
 * `sourceId` names the log the backend holds, which the button looks through;
 * `wanted` says the reader asked for this log's batches before, so a view of
 * it with other filters looks for them without being asked again.
 */
export function Batches({ data, sourceId, wanted, onFind, busy }: { data: MineraExport; sourceId?: string; wanted?: boolean; onFind?: () => void; busy?: boolean }) {
  const [run, setRun] = useState<{ data: MineraExport; error?: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const found = batchesOf(data), looking = run?.data === data && !run.error && !found;
  const error = run?.data === data ? run.error : undefined;
  // Round ON: a log whose events name nobody is told so at once (600,000 cases: after 4 s and 63 MB of "batches" of nobody).
  const nobody = !found && data.resources?.resources.length === 0;
  const find = () => {
    if (!sourceId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRun({ data });
    findBatches(data, sourceId, controller.signal).then(
      () => { if (request.current === controller) setRun(null); },
      (cause: unknown) => { if (request.current === controller) setRun({ data, error: cause instanceof Error ? cause.message : String(cause) }); },
    );
  };
  useEffect(() => {
    if (wanted && !found && !busy && !nobody) find();
    return () => { request.current?.abort(); request.current = null; };
    // Once per view of the log.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, busy]);
  // Not loaded for this (the Timeline's other charts have them); without the cases every batch is listed.
  const traces = loadedTraces(useTraces(data, false));
  const kept = useMemo(() => { const far = found && traces.length ? farDates(traces) : null; return found && far ? nearBatches(found, far.within) : null; }, [found, traces]);
  const all = kept?.analysis ?? found, left = kept?.left ?? 0;
  // Round MJ: events that name no person are not one person's work (BPIC 2012 without its resources: 17,095 "batches").
  // A batch analysis set up in Filters & miner settings still lists them.
  const unnamed = data.batch_discovery || !all ? 0 : all.groups.filter((group) => !group.resource?.trim()).reduce((sum, group) => sum + group.batch_count, 0);
  const analysis = all && unnamed ? { ...all, groups: all.groups.filter((group) => group.resource?.trim()) } : all;
  // The log's own clock, from its times' offsets (round LM-C3).
  const clock = useMemo(() => dataClock(data), [data]);
  return (
    <section className="panel reveal batches-panel">
      <div className="panel-head">
        <h2>Batches</h2>
        {analysis && analysis.groups.length > 0 && <span className="panel-meta">{analysis.groups.length} step-and-person pair{analysis.groups.length === 1 ? "" : "s"}</span>}
      </div>
      {left > 0 && <p className="work-readout far-dates-line">{numberFormat.format(left)} batch{left === 1 ? " is" : "es are"} left out: {left === 1 ? "it is" : "they are"} dated far from all the other events, a date that usually stands for “no date yet”.</p>}
      {unnamed > 0 && analysis && analysis.groups.length > 0 && <p className="work-readout">{numberFormat.format(unnamed)} more {unnamed === 1 ? "is" : "are"} left out: the events do not say who did them.</p>}
      {!analysis ? (
        sourceId && nobody ? <p className="empty-note">{NO_PEOPLE}</p> : sourceId ? (
          <div className="batches-find">
            <p className="empty-note">Batches are steps one person does for several cases in one go (several invoices sent at once, say). Looking for them takes a few seconds on a large log, so it runs on request.</p>
            <button className="btn-ghost" onClick={() => { onFind?.(); find(); }} disabled={busy || looking}>{looking ? "Looking for batches…" : "Find batches"}</button>
            {error && <div className="error-banner" role="alert">{error}</div>}
          </div>
        ) : (
          <p className="empty-note">No batch analysis was returned. Enable batch discovery in Filters &amp; miner settings.</p>
        )
      ) : analysis.groups.length === 0 ? (
        <p className="empty-note">{unnamed > 0 ? NO_PEOPLE : "No batches found in this analysis."}</p>
      ) : (
        <BatchGroups analysis={analysis} data={data} clock={clock} />
      )}
    </section>
  );
}
