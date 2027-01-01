import { useEffect, useMemo, useState } from "react";
import { askForProcessesSlices, besidesAll, eachProcessSlices, type EachProcess as Found } from "../each-process";
import { casesWithValue, type FoundCases } from "../finding-cases";
import type { SummaryItem } from "../report";
import type { ReportRequest } from "../report-findings";
import { inSlices, SlicesStopped } from "../slices";
import type { Trace } from "../types";
import { withUnits } from "../unit-words";

/** A log of more events has it said of the process that is picked alone: the cases are gone through as often again as for all together. */
const MOST_EVENTS = 4_000_000;

/**
 * Round SP: what stands out in each process of the log by itself, once what does in all of them together is known. Null for a log of one process,
 * and until it is known whether it is one; `wanted`: not before this.
 */
export function useEachProcess(request: ReportRequest, wanted = true): { found: Found; done: boolean } | null {
  const { data, traces, working, logSpan, targets, rules, systemMarks } = request, [found, setFound] = useState<{ of: readonly Trace[]; found: Found; done: boolean } | null>(null);
  useEffect(() => {
    if (!wanted || data.event_count > MOST_EVENTS) return;
    const stop = new AbortController(), tell = (now: Found | null, done: boolean) => { if (!stop.signal.aborted) setFound(now && { of: traces, found: now, done }); };
    inSlices(eachProcessSlices(request, (now) => tell(now, false)), stop.signal, undefined, true).then((now) => tell(now, true), (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; });
    return () => stop.abort();
  }, [wanted, data, traces, working.on && working, logSpan?.[0], logSpan?.[1], targets, rules, systemMarks]); // eslint-disable-line react-hooks/exhaustive-deps
  return found && found.of === traces ? found : null;
}

/** Round SQ: helper threads may begin with the processes before all else is found: with `begins` the log is known to be of several. */
export function useProcessesAhead(request: ReportRequest, begins: boolean): void {
  const { data, traces, working, logSpan, targets, rules, systemMarks } = request;
  useEffect(() => {
    if (!begins || data.event_count > MOST_EVENTS) return;
    const stop = new AbortController();
    inSlices(askForProcessesSlices(request), stop.signal, undefined, true).catch((error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; });
    return () => stop.abort();
  }, [begins, data, traces, working.on && working, logSpan?.[0], logSpan?.[1], targets, rules, systemMarks]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Under "In short": what is only so in one of the processes, which the lines above, of all of them together, do not say. */
export function EachProcess({ request, ...shown }: Omit<Parameters<typeof ProcessLines>[0], "now" | "total"> & { request: ReportRequest }) {
  const now = useEachProcess(request);
  return now && <ProcessLines now={now} total={request.data.trace_count} {...shown} />;
}
export function ProcessLines({ now, told, total, keep, busy }: { now: { found: Found; done: boolean }; told: readonly SummaryItem[]; /** Cases shown. */ total: number; keep?: (cases: FoundCases) => void; busy: boolean }) {
  const shown = useMemo(() => besidesAll(now.found, told), [now, told]);
  if (now.done && !shown.length) return null;
  const { label, key } = now.found, level = key.startsWith("case:") ? "case" as const : "event" as const;
  return <section className="each-process" aria-label="In one process alone"><h3 className="in-short-part">In one process alone, by {label}</h3>
    {shown.map(({ value, cases, lines }) => {
      const own = casesWithValue({ key: level === "case" ? key.slice(5) : key, level, label: `${label} “${value}”`, row: { label: value, value, cases, events: 0, median: null, mean: null } }, total);
      return <div key={value} className="each-process-one">
        <p className="each-process-name"><strong>{value}</strong> <span>{cases.toLocaleString("en-US")} cases</span>
          {keep && own && <button type="button" className="link-button in-short-keep" disabled={busy} title={`Filter the log to the ${own.words}: every view is then of these alone. Undo brings the others back.`} onClick={() => keep(own)}>Look at these alone</button>}</p>
        <ul className="compare-sentences">{lines.map(({ text }, index) => <li key={index}>{text.map((run, place) => typeof run === "string" ? withUnits(run) : <strong key={place}>{withUnits(run.b)}</strong>)}</li>)}</ul>
      </div>; })}
    {!now.done && <p className="empty-note" role="status">Looking at the next process…</p>}
  </section>;
}
