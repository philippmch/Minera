import { useEffect, useMemo, useRef, useState } from "react";
import { csvBlob } from "../download";
import { requestLogQuerySchema, downloadQueryBlob } from "../log-query";
import { inSlices } from "../slices";
import { requestStepTimes, sortPairs, unusualPairs, unusualTimesCsv, type PairOrder, type StepMeasure, type StepTimes } from "../temporal-overview";
import { MOST_TIMES, unusualRows, unusualStepSlices, unusualTimeSlices, type UnusualStep } from "../unusual-times";
import { DurationValue } from "./DurationValue";
import { UnusualTimes, type UnusualLog } from "./UnusualTimes";
import { useRowsShown } from "./useRowsShown";

const SHOWN = 15;
const count = (value: number) => value.toLocaleString("en-US");
const said = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

/** Where only the case furthest off is known of each pair of steps. */
const byPairs = (pairs: StepTimes["pairs"]): UnusualStep[] => unusualPairs(pairs).map(({ source: from, target: to, mean: average, unusual: { longer, shorter, example } }) =>
  ({ from, to, average, longer, shorter, times: [{ caseId: example.caseId, from, to, seconds: example.elapsed, average, away: example.distance }] }));

/**
 * The average time (round LM-C257: called typical, which is the median everywhere else) between any two steps of the open log's cases.
 * Round QK: before it the cases whose timing is far from it, which is what one looks for, and what can be done with them.
 */
export function TemporalOverview({ available, mining, dataset, log }: { available: boolean; mining: boolean; dataset: string; log?: UnusualLog }) {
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
  // Round QK: every unusual time of the answer shown, told by the steps it comes from.
  const [listed, setListed] = useState<{ of: StepTimes; steps: UnusualStep[]; whole: boolean } | null>(null);
  useEffect(() => {
    if (!found || sourceId === null || !found.flagged) return;
    const pairs = () => setListed({ of: found, steps: byPairs(found.pairs), whole: false });
    if (unusualRows(found) > MOST_TIMES) { pairs(); return; }
    const abort = new AbortController();
    unusualTimesCsv(sourceId, found.measure, found.zeta, abort.signal)
      .then((csv) => inSlices(function* () { return yield* unusualStepSlices(yield* unusualTimeSlices(csv)); }(), abort.signal))
      .then((steps) => setListed({ of: found, steps, whole: true }), () => { if (!abort.signal.aborted) pairs(); });
    return () => abort.abort();
  }, [found, sourceId]);
  const steps = listed && listed.of === found ? listed : null;
  const download = async () => {
    if (sourceId === null || listing) return;
    const abort = new AbortController(); list.current = abort; setListing(true); setError(null);
    try {
      const text = await unusualTimesCsv(sourceId, measure, zeta, abort.signal);
      if (!abort.signal.aborted) downloadQueryBlob(csvBlob([text]), `${dataset.replace(/\.[^.]+$/, "") || "log"}-unusual-timing.csv`);
    } catch (cause) { if (!abort.signal.aborted) setError(said(cause)); }
    finally { setListing(false); }
  };
  return <>
    {found && found.pairs.length > 0 && <UnusualTimes found={found} steps={steps?.steps ?? null} whole={steps?.whole ?? false} pending={pending} zeta={zeta} onZeta={setZeta} listing={listing} onDownload={() => void download()} log={log} />}
    <section className="panel temporal-overview" aria-label="Average time between steps">
      <div className="panel-head"><h2>Average time between steps</h2>{found && (found.measure === "every" || !found.repeats) && <span className="panel-meta">Temporal profile</span>}</div>
      {!available && <p className="muted">Open a CSV or XES log with timestamps to see the time between its steps.</p>}
      {pending && !found && <p role="status">Measuring the time between steps…</p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {found && found.pairs.length === 0 && <p>No two steps occur in the same case with timestamps, so there is nothing to measure.</p>}
      {found && found.pairs.length > 0 && <StepTimesFound found={found} measure={measure} onMeasure={setMeasure} />}
    </section>
  </>;
}

export function StepTimesFound({ found, measure, onMeasure }: { found: StepTimes; measure: StepMeasure; onMeasure: (measure: StepMeasure) => void }) {
  const [order, setOrder] = useState<PairOrder>("common"), [query, setQuery] = useState("");
  const sorted = useMemo(() => sortPairs(found.pairs, order, query), [found, order, query]);
  const pairRows = useRowsShown(sorted, SHOWN);
  return <>
    <p>For every two steps of a case, one after the other but not only directly: the average time {!found.repeats ? "between them" : found.measure === "next" ? "from one to the next time the other comes" : "from one to every later time the other comes"}, and how much it varies.</p>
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
  </>;
}
