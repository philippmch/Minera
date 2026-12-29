import { useEffect, useMemo, useState } from "react";
import { type FoundBatch, type FoundBatches, batchesOfPair, everyBatch, NO_PEOPLE, wholeBatch } from "../batches-on-demand";
import { downloadBlob } from "../download";
import { type LogClock } from "../log-clock";
import { numberFormat } from "../types";
import { BATCH_EVENTS_SHOWN, BATCH_GROUPS_SHOWN, BATCHES_SHOWN, batchSpan } from "./batch-words";
import { CaseLink } from "./CaseLink";
import { useRowsShown } from "./useRowsShown";

const reason = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const count = (many: number, one: string, more = `${one}s`) => `${numberFormat.format(many)} ${many === 1 ? one : more}`;

function Events({ batch, clock }: { batch: FoundBatch; clock: LogClock }) {
  const rows = useRowsShown(batch.listed, BATCH_EVENTS_SHOWN, { noun: "events" });
  return <>
    <ul className="batch-evidence">
      {rows.shown.map((event, index) => <li key={index}><span>case <CaseLink id={event.caseId} from="a batch" /></span><span>{batchSpan(event.time, event.time, clock)}</span></li>)}
    </ul>
    {rows.more}
  </>;
}

/** A batch in one line; what is in it folds out, the rest of a long one read when it is asked for. */
function Batch({ found, place, index, batch, clock }: { found: FoundBatches; place: number; index: number; batch: FoundBatch; clock: LogClock }) {
  const [open, setOpen] = useState(false), [whole, setWhole] = useState<FoundBatch | null>(null), [state, setState] = useState<"" | "reading" | string>("");
  const together = batch.start === batch.complete;
  const readAll = () => { setState("reading"); wholeBatch(found, place, index).then((all) => { setWhole(all); setState(""); }, (cause: unknown) => setState(reason(cause))); };
  return (
    <details className="batch-card" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="batch-card-head">
        <strong>{together ? "All at once" : "One after another"}</strong>
        <span className="batch-card-meta">{count(batch.events, "event")} of {count(batch.cases, "case")}</span>
        <span>{batchSpan(batch.start, batch.complete, clock)}</span>
      </summary>
      {open && <Events key={whole ? "all" : "first"} batch={whole ?? batch} clock={clock} />}
      {open && !whole && batch.listed.length < batch.events && <button type="button" className="btn-ghost" disabled={state === "reading"} onClick={readAll}>{state === "reading" ? "Reading the events…" : `Read all ${numberFormat.format(batch.events)} events`}</button>}
      {open && state !== "" && state !== "reading" && <p className="filters-hint" role="alert">{state}</p>}
    </details>
  );
}

function Pair({ found, place, clock }: { found: FoundBatches; place: number; clock: LogClock }) {
  const pair = found.pairs[place];
  const places = useMemo(() => Array.from({ length: pair.batches }, (_, index) => index), [pair]);
  const { shown, more } = useRowsShown(places, BATCHES_SHOWN, { noun: "batches" });
  const [read, setRead] = useState<readonly FoundBatch[]>(() => found.read.get(place) ?? []), [error, setError] = useState("");
  const wanted = shown.length;
  useEffect(() => {
    if (read.length >= wanted) return;
    const controller = new AbortController();
    batchesOfPair(found, place, wanted, controller.signal).then((batches) => { setRead(batches); setError(""); }, (cause: unknown) => { if (!controller.signal.aborted) setError(reason(cause)); });
    return () => controller.abort();
  }, [found, place, wanted, read.length]);
  return (
    <article className="batch-group">
      <div className="batch-group-head">
        <h3>{pair.activity || "(step without a name)"}</h3>
        <span className="panel-meta">{pair.resource} · {count(pair.batches, "batch", "batches")} · {count(pair.events, "event")}</span>
      </div>
      <div className="batch-list">
        {read.slice(0, wanted).map((batch, index) => <Batch key={index} found={found} place={place} index={index} batch={batch} clock={clock} />)}
        {read.length < wanted && (error ? <p className="filters-hint" role="alert">{error}</p> : <p className="filters-hint" role="status">Reading more batches…</p>)}
        {more}
      </div>
    </article>
  );
}

/** What "Find batches" found: the pairs of a step and a person with the most batched events first, ten at a time. */
export function FoundBatchesView({ found, clock }: { found: FoundBatches; clock: LogClock }) {
  const places = useMemo(() => found.pairs.map((_, place) => place), [found]);
  const rows = useRowsShown(places, BATCH_GROUPS_SHOWN, { noun: "pairs", text: (place) => `${found.pairs[place].activity} ${found.pairs[place].resource}` });
  const [writing, setWriting] = useState(false), [error, setError] = useState("");
  const save = () => { setWriting(true); setError(""); everyBatch(found).then((file) => downloadBlob(file, "batches.csv"), (cause: unknown) => setError(reason(cause))).finally(() => setWriting(false)); };
  if (found.pairs.length === 0) return <p className="empty-note">{found.nobodys > 0 ? NO_PEOPLE : "No batches found: nobody did the same step for several cases within 15 minutes."}</p>;
  const top = found.pairs[0];
  return (
    <>
      <p className="query-intro">
        {count(found.batches, "batch", "batches")} of {count(found.events, "event")} in {count(found.pairs.length, "step-and-person pair")}, each event within 15 minutes of the one before.
        {" "}Most batched: <strong>{top.activity || "(step without a name)"}</strong> by {top.resource} ({count(top.events, "event")}).
      </p>
      {found.nobodys > 0 && <p className="work-readout">{numberFormat.format(found.nobodys)} more {found.nobodys === 1 ? "is" : "are"} left out: the events do not say who did them.</p>}
      {found.untimed > 0 && <p className="work-readout">{count(found.untimed, "event")} without a readable time {found.untimed === 1 ? "is" : "are"} not looked at.</p>}
      {rows.find}
      <div className="batch-groups">
        {rows.shown.map((place) => <Pair key={place} found={found} place={place} clock={clock} />)}
      </div>
      <div className="query-actions">
        {rows.more}
        <button type="button" className="btn-ghost" disabled={writing} onClick={save}>Download all batches as CSV</button>
        {writing && <span role="status">Writing the file…</span>}
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
    </>
  );
}
