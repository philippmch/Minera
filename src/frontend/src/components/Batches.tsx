import { useEffect, useMemo, useRef, useState } from "react";
import { findBatches, foundBatchesOf, NO_PEOPLE } from "../batches-on-demand";
import { farDates } from "../far-dates";
import { loadedTraces, useTraces } from "../mine-traces";
import { BATCH_EVENTS_SHOWN, BATCH_GROUPS_SHOWN, BATCHES_SHOWN, batchSpan, toDate } from "./batch-words";
import { CaseLink } from "./CaseLink";
import { FoundBatchesView } from "./FoundBatches";
import { useRowsShown } from "./useRowsShown";
import { type BatchDiscoveryExport, type BatchGroup, type BatchInstance, type MineraExport, numberFormat } from "../types";
import { dataClock, type LogClock } from "../log-clock";

export { BATCH_GROUPS_SHOWN, BATCHES_SHOWN, batchSpan } from "./batch-words";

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

/** The events of a pair up to which each batch's are drawn before it is opened. */
const DRAWN_AT_ONCE = 1_000;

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
  const mined = data.batch_discovery, found = mined ? undefined : foundBatchesOf(data);
  const looking = run?.data === data && !run.error, error = run?.data === data ? run.error : undefined;
  // Round ON: a log whose events name nobody is told so at once (600,000 cases: after 4 s and 63 MB of "batches" of nobody).
  const nobody = !mined && !found && data.resources?.resources.length === 0;
  // Not loaded for this (the Timeline's other charts have them); without the cases every batch is listed.
  const traces = loadedTraces(useTraces(data, false)), asked = mined !== undefined || found !== undefined || looking;
  const far = useMemo(() => asked && traces.length ? farDates(traces) : null, [asked, traces]);
  const find = (within?: readonly [number, number]) => {
    if (!sourceId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRun({ data });
    findBatches(data, sourceId, controller.signal, within).then(
      () => { if (request.current === controller) setRun(null); },
      (cause: unknown) => { if (request.current === controller) setRun({ data, error: cause instanceof Error ? cause.message : String(cause) }); },
    );
  };
  useEffect(() => {
    if (wanted && !mined && !found && !busy && !nobody) find();
    return () => { request.current?.abort(); request.current = null; };
    // Once per view of the log.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, busy]);
  // Round PQ: batches at a filler date (9999-12-31) are left out by the backend, once such dates are known.
  // The end is a millisecond later, as the page's times have no more digits.
  const from = far ? far.within[0] / 1000 : 0, to = far ? (far.within[1] + 1) / 1000 : 0;
  const again = !!far && !!found && !found.within && !looking && !error && (found.first < from || found.last > to);
  useEffect(() => {
    if (again && !busy) find([from, to]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again, busy]);
  const near = useMemo(() => mined && far ? nearBatches(mined, far.within) : null, [mined, far]);
  const analysis = near?.analysis ?? mined, left = near?.left ?? found?.outside ?? 0;
  const pairs = analysis?.groups.length ?? found?.pairs.length ?? 0;
  // The log's own clock, from its times' offsets (round LM-C3).
  const clock = useMemo(() => dataClock(data), [data]);
  return (
    <section className="panel reveal batches-panel">
      <div className="panel-head">
        <h2>Batches</h2>
        {pairs > 0 && <span className="panel-meta">{numberFormat.format(pairs)} step-and-person pair{pairs === 1 ? "" : "s"}</span>}
      </div>
      {left > 0 && <p className="work-readout far-dates-line">{numberFormat.format(left)} batch{left === 1 ? " is" : "es are"} left out: {left === 1 ? "it is" : "they are"} dated far from all the other events, a date that usually stands for “no date yet”.</p>}
      {analysis ? (
        analysis.groups.length === 0 ? <p className="empty-note">No batches found in this analysis.</p> : <BatchGroups analysis={analysis} data={data} clock={clock} />
      ) : found ? (
        <FoundBatchesView key={found.within ? "near" : "all"} found={found} clock={clock} />
      ) : sourceId && nobody ? <p className="empty-note">{NO_PEOPLE}</p> : sourceId ? (
        <div className="batches-find">
          <p className="empty-note">Batches are steps one person does for several cases in one go (several invoices sent at once, say).</p>
          <button className="btn-ghost" onClick={() => { onFind?.(); find(); }} disabled={busy || looking}>{looking ? "Looking for batches…" : "Find batches"}</button>
          {error && <div className="error-banner" role="alert">{error}</div>}
        </div>
      ) : (
        <p className="empty-note">No batch analysis was returned. Enable batch discovery in Filters &amp; miner settings.</p>
      )}
    </section>
  );
}
