import { useMemo, useState } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { EACH_DAY, newCaseText, PAUSES } from "../csv-visits";
import { burstSlices, casesKeptWhole, keepCasesWhole, pauseCounts, type PauseCounts } from "../log-pauses";
import { helpedByCases } from "../finding-help";
import { SLICED_EVENTS } from "../slices";
import { findStartSource } from "../step-durations";
import { useSliced } from "./useSliced";

const casesText = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;

function PauseOptions({ counts, never }: { counts: PauseCounts | null; never?: string }) {
  const made = (count: number | undefined) => count === undefined ? "" : ` (${casesText(count)})`;
  return <>
    {never !== undefined && <option value="">{never}{made(counts?.whole)}</option>}
    {PAUSES.map((minutes) => <option key={minutes} value={minutes}>{newCaseText(minutes)}{made(counts?.cases.get(minutes))}</option>)}
    <option value={EACH_DAY}>{newCaseText(EACH_DAY)}{made(counts?.cases.get(EACH_DAY))}</option>
  </>;
}

/** Round LM-C94: the pause the open log's cases were made by, and another one without going through the column picker. */
export function PauseSelect({ data, pause, of, filtered = false, onApply }: {
  data: MineraExport; pause: number;
  /** Whose events a case has; null for the log as a whole, undefined where the file does not name it (its own cases). */
  of: string | null | undefined;
  /** The open log lacks events, so no pause's cases can be counted. */
  filtered?: boolean; onApply: (pause: number | undefined) => void;
}) {
  const traces = loadedTraces(useTraces(data, !filtered)), start = useMemo(() => findStartSource(traces), [traces]);
  const counts = useSliced(() => pauseCounts(traces, start, true), [traces, start], data.event_count <= SLICED_EVENTS);
  const [chosen, setChosen] = useState(String(pause));
  return (
    <span className="pause-select">
      <label>A new case starts{" "}
        <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
          <PauseOptions counts={filtered || !traces.length ? null : counts} never={of === null ? undefined : of === undefined ? "never: the cases of the file" : `never: all events of one ${of} are a case`} />
        </select>
      </label>
      {chosen !== String(pause) && <button type="button" className="lifecycle-steps-action" onClick={() => onApply(chosen === "" ? undefined : Number(chosen))}>Read again</button>}
    </span>
  );
}

/** Round LM-C94: a log with one case for all that someone ever did, whose steps come in bursts: a new case can start after a pause. */
export function BurstsNotice({ data, of, log, onApply }: { data: MineraExport; /** The case column of a table. */ of?: string; log: string; onApply: (pause: number) => void }) {
  const [kept, setKept] = useState(() => casesKeptWhole(log)), [chosen, setChosen] = useState<number | null>(null);
  const traces = loadedTraces(useTraces(data, !kept)), start = useMemo(() => findStartSource(traces), [traces]);
  const found = useSliced(() => helpedByCases("bursts", traces, () => burstSlices(traces, start)), [traces, start], data.event_count <= SLICED_EVENTS);
  if (kept || !found) return null;
  const pause = chosen ?? found.pause;
  return (
    <div className="lifecycle-steps-notice bursts-notice" role="status">
      <p>
        <strong>Each case may hold several.</strong> The {casesText(found.whole)}{of ? <> (one for each “{of}”)</> : ""} come back again and again: their steps come in {found.bursts.toLocaleString("en-US")} bursts,
        and after a pause they mostly begin and end as they did before. With a new case for each burst, the map and the variants show how one visit, shift or session goes.
      </p>
      <div className="query-actions">
        <label className="pause-select">A new case starts{" "}
          <select value={pause} onChange={(event) => setChosen(Number(event.target.value))}><PauseOptions counts={found} /></select>
        </label>
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(pause)}>Split the cases</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(log); setKept(true); }}>Keep them whole</button>
      </div>
    </div>
  );
}
