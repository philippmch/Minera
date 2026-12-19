import { useMemo, useState } from "react";
import { type BatchDiscoveryExport, type BatchGroup, type BatchInstance, type MineraExport, numberFormat } from "../types";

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

function toDate(value: number): Date | null {
  if (!Number.isFinite(value)) return null;
  const date = new Date(Math.abs(value) < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** An instant as the rest of the app writes it: "2011-04-21 12:49:47" (UTC). */
function instant(value: number): string {
  const date = toDate(value);
  return date ? date.toISOString().slice(0, 19).replace("T", " ") : Number.isFinite(value) ? String(value) : "unknown time";
}

/** A span, with the date written once when both ends fall on the same day (round LM-C2). */
export function batchSpan(start: number, complete: number): string {
  const from = instant(start), to = instant(complete);
  if (from === to) return `${from} UTC`;
  if (from.length === 19 && to.length === 19 && from.slice(0, 10) === to.slice(0, 10)) return `${from} – ${to.slice(11)} UTC`;
  return `${from} – ${to} UTC`;
}

const groupEvents = (group: BatchGroup) => Number.isFinite(group.event_count) ? group.event_count : (group.batches ?? []).reduce((sum, batch) => sum + (batch.events ?? []).length, 0);
const activityName = (group: BatchGroup, data: MineraExport) => group.activity_label ??
  (group.activity === null ? "(custom activity)" : data.activities[group.activity]?.name ?? `Activity ${group.activity}`);

/** Batches listed per pair before "Show all". */
export const BATCHES_SHOWN = 20;

function Group({ group, data }: { group: BatchGroup; data: MineraExport }) {
  const [all, setAll] = useState(false);
  const activity = activityName(group, data);
  const resource = group.resource?.trim() || "(missing resource)";
  const batches = group.batches ?? [];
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
          {(all ? batches : batches.slice(0, BATCHES_SHOWN)).map((batch, index) => {
            const events = batch.events ?? [];
            const cases = new Set(events.map((event) => event.case_id)).size;
            // One line per batch; its events fold out (a busy log has thousands of batches).
            return (
              <details className="batch-card" key={`${batch.type}-${index}`}>
                <summary className="batch-card-head">
                  <strong title={TYPE_HINTS[batch.type]}>{LABELS[batch.type] ?? batch.type}</strong>
                  <span className="batch-card-meta">{events.length} event{events.length === 1 ? "" : "s"} of {cases} case{cases === 1 ? "" : "s"}</span>
                  <span>{batchSpan(batch.start, batch.complete)}</span>
                </summary>
                {events.length > 0 && (
                  <ul className="batch-evidence">
                    {events.map((event, eventIndex) => (
                      <li key={`${event.case_id}-${event.trace_index}-${event.event_index}-${eventIndex}`}>
                        <span>case {event.case_id || "(missing case)"}</span>
                        <span>{batchSpan(event.start, event.complete)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            );
          })}
          {!all && batches.length > BATCHES_SHOWN && (
            <button className="btn-ghost" onClick={() => setAll(true)}>Show all {numberFormat.format(batches.length)} batches</button>
          )}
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
function BatchGroups({ analysis, data }: { analysis: BatchDiscoveryExport; data: MineraExport }) {
  const [all, setAll] = useState(false);
  const ordered = useMemo(() => analysis.groups.map((group, index) => ({ group, index }))
    .sort((a, b) => groupEvents(b.group) - groupEvents(a.group) || a.index - b.index), [analysis]);
  const batches = analysis.groups.reduce((sum, group) => sum + (Number.isFinite(group.batch_count) ? group.batch_count : (group.batches ?? []).length), 0);
  const events = analysis.groups.reduce((sum, group) => sum + groupEvents(group), 0);
  const top = ordered[0].group;
  const shown = all ? ordered : ordered.slice(0, BATCH_GROUPS_SHOWN);
  return (
    <>
      <p className="query-intro">
        {numberFormat.format(batches)} batch{batches === 1 ? "" : "es"} of {numberFormat.format(events)} events in {numberFormat.format(ordered.length)} step-and-person pair{ordered.length === 1 ? "" : "s"}.
        {" "}Most batched: <strong>{activityName(top, data)}</strong> by {top.resource?.trim() || "(missing resource)"} ({numberFormat.format(groupEvents(top))} events).
      </p>
      <div className="batch-groups">
        {shown.map(({ group, index }) => <Group key={`${group.activity}-${group.resource}-${index}`} group={group} data={data} />)}
      </div>
      {ordered.length > shown.length && (
        <div className="query-actions"><button className="btn-ghost" onClick={() => setAll(true)}>Show all {numberFormat.format(ordered.length)} pairs</button></div>
      )}
    </>
  );
}

export function Batches({ data, onFind, busy }: { data: MineraExport; onFind?: () => void; busy?: boolean }) {
  const analysis: BatchDiscoveryExport | undefined = data.batch_discovery;
  return (
    <section className="panel reveal batches-panel">
      <div className="panel-head">
        <h2>Batches</h2>
        {analysis && <span className="panel-meta">{analysis.groups.length} step-and-person pair{analysis.groups.length === 1 ? "" : "s"}</span>}
      </div>
      {!analysis ? (
        onFind ? (
          <div className="batches-find">
            <p className="empty-note">Batches are steps one person does for several cases in one go (several invoices sent at once, say). Looking for them takes a moment on a large log, so it runs on request.</p>
            <button className="btn-ghost" onClick={onFind} disabled={busy}>{busy ? "Working…" : "Find batches"}</button>
          </div>
        ) : (
          <p className="empty-note">No batch analysis was returned. Enable batch discovery in Filters &amp; miner settings.</p>
        )
      ) : analysis.groups.length === 0 ? (
        <p className="empty-note">No batches found in this analysis.</p>
      ) : (
        <BatchGroups analysis={analysis} data={data} />
      )}
    </section>
  );
}
