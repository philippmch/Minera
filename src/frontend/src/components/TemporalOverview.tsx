import { useEffect, useMemo, useRef, useState } from "react";
import { csvBlob } from "../download";
import { requestLogQuerySchema, downloadQueryBlob } from "../log-query";
import { requestStepTimes, sortPairs, unusualPairs, unusualTimesCsv, type PairOrder, type StepMeasure, type StepTimes } from "../temporal-overview";
import { CardRows } from "./CardRows";
import { CaseLink } from "./CaseLink";
import { DurationValue } from "./DurationValue";
import { percent } from "./Conformance";
import { useRowsShown } from "./useRowsShown";

const SHOWN = 25;
const ZETAS = [1, 2, 3, 6] as const;
const count = (value: number) => value.toLocaleString("en-US");
const said = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

/**
 * The average time (round LM-C257: called typical, which is the median everywhere else) between any two steps of the open log's cases, and the
 * cases whose timing is far from it.
 */
export function TemporalOverview({ available, mining, dataset }: { available: boolean; mining: boolean; dataset: string }) {
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [measure, setMeasure] = useState<StepMeasure>("next"), [zeta, setZeta] = useState<number>(3);
  const [found, setFound] = useState<StepTimes | null>(null);
  const [pending, setPending] = useState(false), [listing, setListing] = useState(false), [error, setError] = useState<string | null>(null);
  const list = useRef<AbortController | null>(null);
  useEffect(() => {
    setFound(null); setSourceId(null); setError(null);
    if (!available || mining) return;
    const abort = new AbortController(); setPending(true);
    requestLogQuerySchema(abort.signal).then((schema) => { if (!abort.signal.aborted) setSourceId(schema.source_id); },
      (cause) => { if (!abort.signal.aborted) { setError(said(cause)); setPending(false); } });
    return () => { abort.abort(); list.current?.abort(); };
  }, [available, mining]);
  // What was found before stays while another way of measuring is worked out.
  useEffect(() => {
    if (sourceId === null) return;
    const abort = new AbortController(); setPending(true); setError(null);
    requestStepTimes(sourceId, measure, zeta, abort.signal)
      .then((next) => { if (!abort.signal.aborted) setFound(next); }, (cause) => { if (!abort.signal.aborted) setError(said(cause)); })
      .finally(() => { if (!abort.signal.aborted) setPending(false); });
    return () => abort.abort();
  }, [sourceId, measure, zeta]);
  const download = async () => {
    if (sourceId === null || listing) return;
    const abort = new AbortController(); list.current = abort; setListing(true); setError(null);
    try {
      const text = await unusualTimesCsv(sourceId, measure, zeta, abort.signal);
      if (!abort.signal.aborted) downloadQueryBlob(csvBlob([text]), `${dataset.replace(/\.[^.]+$/, "") || "log"}-unusual-timing.csv`);
    } catch (cause) { if (!abort.signal.aborted) setError(said(cause)); }
    finally { setListing(false); }
  };
  return <section className="panel temporal-overview" aria-label="Average time between steps">
    <div className="panel-head"><h2>Average time between steps</h2>{found && (found.measure === "every" || !found.repeats) && <span className="panel-meta">Temporal profile</span>}</div>
    <p>For every two steps that occur in the same case, one after the other (not only directly), the average time {!found?.repeats ? "between them" : found.measure === "next" ? "from one to the next time the other comes" : "from one to every later time the other comes"} and how much it varies. Cases far from these averages are listed below.</p>
    {!available && <p className="muted">Open a CSV or XES log with timestamps to see the time between its steps.</p>}
    {pending && !found && <p role="status">Measuring the time between steps…</p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {found && found.pairs.length === 0 && <p>No two steps occur in the same case with timestamps, so there is nothing to measure.</p>}
    {found && found.pairs.length > 0 && <StepTimesFound found={found} pending={pending} listing={listing} measure={measure} zeta={zeta} onMeasure={setMeasure} onZeta={setZeta} onDownload={() => void download()} />}
  </section>;
}

export function StepTimesFound({ found, pending = false, listing = false, measure, zeta, onMeasure, onZeta, onDownload }: {
  found: StepTimes; pending?: boolean; listing?: boolean; measure: StepMeasure; zeta: number;
  onMeasure: (measure: StepMeasure) => void; onZeta: (zeta: number) => void; onDownload: () => void;
}) {
  const [order, setOrder] = useState<PairOrder>("common"), [query, setQuery] = useState("");
  const sorted = useMemo(() => sortPairs(found.pairs, order, query), [found, order, query]), unusual = useMemo(() => unusualPairs(found.pairs), [found]);
  const pairRows = useRowsShown(sorted, SHOWN), unusualRows = useRowsShown(unusual, SHOWN, { noun: "pairs" });
  return <>
    <div className="query-options">
      <label className="filters-field"><span>Find a step</span><input type="search" value={query} placeholder="Activity name" onChange={(event) => setQuery(event.target.value)} /></label>
      <label className="filters-field"><span>Order</span><select value={order} onChange={(event) => setOrder(event.target.value as PairOrder)}>
        <option value="common">Most common pairs first</option><option value="longest">Longest average time first</option><option value="variable">Most varying time first</option>
      </select></label>
      {found.repeats && <label className="filters-field"><span>Where a case has a step more than once</span><select value={measure} onChange={(event) => onMeasure(event.target.value as StepMeasure)}>
        <option value="next">measure to the next time the other step comes</option><option value="every">measure to every later time it comes (temporal profile)</option>
      </select></label>}
    </div>
    <div className="activity-table-scroll"><table className="temporal-pairs"><thead><tr><th>From</th><th>To</th><th title="How often the second step follows the first in a case">Times seen</th><th>Average time</th><th>Varies by</th></tr></thead><tbody>
      {pairRows.shown.map((pair) => <tr key={pair.source + "\u0000" + pair.target}><td>{pair.source}</td><td>{pair.target}</td><td>{count(pair.times)}</td><td><DurationValue seconds={pair.mean} /></td><td>± <DurationValue seconds={pair.deviation} /></td></tr>)}
    </tbody></table></div>
    <p className="muted">{sorted.length === found.pairs.length ? `${count(found.pairs.length)} pairs of steps in ${count(found.cases)} cases.` : `${count(sorted.length)} of ${count(found.pairs.length)} pairs match.`}
      {found.leftOut > 0 && ` ${count(found.leftOut)} ${found.leftOut === 1 ? "event" : "events"} without a readable time or step ${found.leftOut === 1 ? "is" : "are"} left out.`}
      {" "}{pairRows.more}</p>
    <h3>Cases with unusual timing</h3>
    <div className="query-options">
      <label className="filters-field"><span>Unusual means</span><select aria-label="Unusual timing threshold" value={zeta} onChange={(event) => onZeta(Number(event.target.value))}>
        {ZETAS.map((value) => <option key={value} value={value}>more than {value} standard deviation{value === 1 ? "" : "s"} from the average</option>)}
      </select></label>
    </div>
    <div role="status">
      {pending ? <p>Checking every case…</p>
        : <p><strong>{found.flagged === 0 ? `No case of ${count(found.cases)} has unusual timing.` : `${count(found.flagged)} of ${count(found.cases)} cases (${percent(found.cases ? found.flagged / found.cases : 0)}) have at least one pair of steps with unusual timing.`}</strong></p>}
    </div>
    {unusual.length > 0 && <>
      <CardRows className="activity-table-scroll" lead={2}><table className="temporal-unusual"><thead><tr><th>From</th><th>To</th><th>Cases</th><th>Average time</th><th>Furthest off</th></tr></thead><tbody>
        {unusualRows.shown.map(({ source, target, mean, unusual: { longer, shorter, example } }) => <tr key={source + "\u0000" + target}><td>{source}</td><td>{target}</td>
          <td>{count(longer + shorter)}<small className="muted"> ({longer > 0 && shorter > 0 ? `${count(longer)} longer, ${count(shorter)} shorter` : longer > 0 ? "longer" : "shorter"})</small></td>
          <td><DurationValue seconds={mean} /></td>
          <td>{/^case/i.test(example.caseId) ? "" : "Case "}<CaseLink id={example.caseId} from="the time between steps" />: <DurationValue seconds={example.elapsed} /> <small className="muted">({example.distance.toFixed(1)} standard deviations)</small></td></tr>)}
      </tbody></table></CardRows>
      <div className="query-actions">
        {unusualRows.more}
        <button type="button" className="btn-ghost" disabled={pending || listing} onClick={onDownload}>{listing ? "Listing the unusual timings…" : "Download unusual timings (CSV)"}</button>
      </div>
    </>}
  </>;
}
