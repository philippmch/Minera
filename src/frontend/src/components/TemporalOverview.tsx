import { useEffect, useMemo, useRef, useState } from "react";
import { csvBlob } from "../download";
import { requestLogQuerySchema, downloadQueryBlob } from "../log-query";
import { checkTemporalProfile, discoverTemporalPairs, sortPairs, unusualTiming, unusualTimingCsv, type PairOrder, type ProfileTuple, type TemporalPair } from "../temporal-overview";
import type { TemporalConformanceDeviation } from "../types";
import { DurationValue } from "./DurationValue";
import { percent } from "./Conformance";

const SHOWN = 25;
const ZETAS = [1, 2, 3, 6] as const;

/**
 * The open log's temporal profile in plain terms: the typical time between
 * any two steps of a case, and the cases whose timing is far from it.
 */
export function TemporalOverview({ available, mining, dataset }: { available: boolean; mining: boolean; dataset: string }) {
  const [profile, setProfile] = useState<{ sourceId: string; pairs: TemporalPair[]; tuples: ProfileTuple[]; cases: number } | null>(null);
  const [traces, setTraces] = useState<TemporalConformanceDeviation[][] | null>(null);
  const [zeta, setZeta] = useState<number>(3), [order, setOrder] = useState<PairOrder>("common"), [query, setQuery] = useState(""), [all, setAll] = useState(false), [allUnusual, setAllUnusual] = useState(false);
  const [pending, setPending] = useState<"profile" | "check" | null>(null), [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    controller.current?.abort(); setProfile(null); setTraces(null); setError(null);
    if (!available || mining) return;
    const abort = new AbortController(); controller.current = abort; setPending("profile");
    (async () => {
      try {
        const schema = await requestLogQuerySchema(abort.signal);
        const found = await discoverTemporalPairs(schema.source_id, abort.signal);
        if (!abort.signal.aborted) setProfile({ sourceId: schema.source_id, pairs: found.pairs, tuples: found.profile, cases: found.cases });
      } catch (cause) { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
      finally { if (controller.current === abort) setPending(null); }
    })();
    return () => abort.abort();
  }, [available, mining]);
  useEffect(() => {
    if (!profile || !profile.tuples.length) return;
    const abort = new AbortController(); controller.current = abort; setPending("check"); setTraces(null);
    checkTemporalProfile(profile.sourceId, profile.tuples, zeta, abort.signal)
      .then((found) => { if (!abort.signal.aborted) setTraces(found); })
      .catch((cause) => { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (controller.current === abort) setPending(null); });
    return () => abort.abort();
  }, [profile, zeta]);
  const sorted = useMemo(() => profile ? sortPairs(profile.pairs, order, query) : [], [profile, order, query]);
  const unusual = useMemo(() => traces && profile ? unusualTiming(traces, profile.pairs) : null, [traces, profile]);
  const shown = all ? sorted : sorted.slice(0, SHOWN);
  const unusualShown = unusual ? (allUnusual ? unusual.pairs : unusual.pairs.slice(0, SHOWN)) : [];
  const download = () => { if (traces && profile) downloadQueryBlob(csvBlob([unusualTimingCsv(traces, profile.pairs)]), `${dataset.replace(/\.[^.]+$/, "") || "log"}-unusual-timing.csv`); };
  return <section className="panel temporal-overview" aria-label="Typical time between steps">
    <div className="panel-head"><h2>Typical time between steps</h2><span className="panel-meta">Temporal profile</span></div>
    <p>For every two steps that occur in the same case, one after the other (not only directly), the average time between them and how much it varies. Cases far from these typical times are listed below.</p>
    {!available && <p className="muted">Open a CSV or XES log with timestamps to see its temporal profile.</p>}
    {pending === "profile" && <p role="status">Measuring the time between steps…</p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {profile && profile.pairs.length === 0 && <p>No two steps occur in the same case with timestamps, so there is nothing to measure.</p>}
    {profile && profile.pairs.length > 0 && <>
      <div className="query-options">
        <label className="filters-field"><span>Find a step</span><input type="search" value={query} placeholder="Activity name" onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="filters-field"><span>Order</span><select value={order} onChange={(event) => setOrder(event.target.value as PairOrder)}>
          <option value="common">Most common pairs first</option><option value="longest">Longest typical time first</option><option value="variable">Most varying time first</option>
        </select></label>
      </div>
      <div className="activity-table-scroll"><table className="temporal-pairs"><thead><tr><th>From</th><th>To</th><th title="How often the second step follows the first in a case">Times seen</th><th>Typical time</th><th>Varies by</th></tr></thead><tbody>
        {shown.map((pair) => <tr key={pair.source + "\u0000" + pair.target}><td>{pair.source}</td><td>{pair.target}</td><td>{pair.cases.toLocaleString("en-US")}</td><td><DurationValue seconds={pair.mean} /></td><td>± <DurationValue seconds={pair.deviation} /></td></tr>)}
      </tbody></table></div>
      <p className="muted">{sorted.length === profile.pairs.length ? `${profile.pairs.length.toLocaleString("en-US")} pairs of steps in ${profile.cases.toLocaleString("en-US")} cases.` : `${sorted.length.toLocaleString("en-US")} of ${profile.pairs.length.toLocaleString("en-US")} pairs match.`}
        {sorted.length > SHOWN && <> <button className="btn-ghost" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${sorted.length.toLocaleString("en-US")}`}</button></>}</p>
      <h3>Cases with unusual timing</h3>
      <div className="query-options">
        <label className="filters-field"><span>Unusual means</span><select aria-label="Unusual timing threshold" value={zeta} onChange={(event) => setZeta(Number(event.target.value))}>
          {ZETAS.map((value) => <option key={value} value={value}>more than {value} standard deviation{value === 1 ? "" : "s"} from the typical time</option>)}
        </select></label>
      </div>
      {pending === "check" && <p role="status">Checking every case…</p>}
      {unusual && <div role="status">
        <p><strong>{unusual.flagged === 0 ? `No case of ${unusual.cases.toLocaleString("en-US")} has unusual timing.` : `${unusual.flagged.toLocaleString("en-US")} of ${unusual.cases.toLocaleString("en-US")} cases (${percent(unusual.cases ? unusual.flagged / unusual.cases : 0)}) have at least one pair of steps with unusual timing.`}</strong></p>
        {unusual.pairs.length > 0 && <>
          <div className="activity-table-scroll"><table className="temporal-unusual"><thead><tr><th>From</th><th>To</th><th>Cases</th><th>Typical time</th><th>Furthest off</th></tr></thead><tbody>
            {unusualShown.map((pair) => <tr key={pair.source + "\u0000" + pair.target}><td>{pair.source}</td><td>{pair.target}</td>
              <td>{pair.cases.toLocaleString("en-US")}{pair.shorter > 0 && pair.longer > 0 ? <small className="muted"> ({pair.longer} longer, {pair.shorter} shorter)</small> : <small className="muted"> ({pair.longer > 0 ? "longer" : "shorter"})</small>}</td>
              <td><DurationValue seconds={pair.mean} /></td>
              <td>{/^case/i.test(pair.example.caseId) ? pair.example.caseId : `Case ${pair.example.caseId}`}: <DurationValue seconds={pair.example.elapsed} /> <small className="muted">({pair.example.distance.toFixed(1)} standard deviations)</small></td></tr>)}
          </tbody></table></div>
          <div className="query-actions">
            {unusual.pairs.length > SHOWN && <button className="btn-ghost" onClick={() => setAllUnusual(!allUnusual)}>{allUnusual ? `Show the first ${SHOWN}` : `Show all ${unusual.pairs.length.toLocaleString("en-US")} pairs`}</button>}
            <button className="btn-ghost" onClick={download}>Download unusual timings (CSV)</button>
          </div>
        </>}
      </div>}
    </>}
  </section>;
}
