import { useEffect, useMemo, useState } from "react";
import { framedCases, logCaseStarts, recentFrame, startSpan, type CaseStart } from "../log-sample";
import { shownLogName } from "../opened-log-file";

const count = (value: number) => value.toLocaleString("en-US");

/**
 * Round LM-C10: a log too large for the server opens as the cases started in
 * a time frame the user picks ("the cases of 2024"), not only as a spread or
 * the most recent cases. The log is read once for when each case started;
 * the frame then counts its cases and events as it is typed and says whether
 * they fit the server.
 */
export function SampleFrameChooser({ file, options, budgetEvents, onOpen, onCancel }: {
  file: File;
  options: { delimiter?: string; caseColumn?: string; timestampColumn?: string; xesTimestampAttribute?: string };
  /** The events the server mines (about). */
  budgetEvents: number;
  onOpen: (frame: { from: string; to: string }) => void;
  onCancel: () => void;
}) {
  const [starts, setStarts] = useState<Map<string, CaseStart> | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  useEffect(() => {
    let live = true;
    logCaseStarts(file, options).then(read => {
      if (!live) return;
      setStarts(read);
      const frame = recentFrame(read, budgetEvents);
      if (frame) { setFrom(frame.from); setTo(frame.to); }
    }).catch((cause: unknown) => { if (live) setFailed(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
    // Once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  const span = useMemo(() => starts ? startSpan(starts) : null, [starts]);
  const picked = useMemo(() => starts && from && to && from <= to ? framedCases(starts, from, to) : null, [starts, from, to]);
  if (failed) return <div className="sample-frame" role="alert">Could not read when the cases of {shownLogName(file.name)} started: {failed} <button type="button" className="btn-ghost" onClick={onCancel}>Close</button></div>;
  if (!starts) return <div className="sample-frame" role="status">Reading when each case of {shownLogName(file.name)} started…</div>;
  if (!span) return <div className="sample-frame" role="alert">The times of {shownLogName(file.name)} could not be read as dates, so its cases cannot be picked by time; open a sample of the cases instead. <button type="button" className="btn-ghost" onClick={onCancel}>Close</button></div>;
  const over = picked !== null && picked.events > budgetEvents;
  const empty = picked !== null && picked.ids.size === 0;
  return <div className="sample-frame" role="group" aria-label="Cases started in a time frame">
    <p>Its {count(span.timedCases)} cases started from {span.first} to {span.last}{span.timedCases < span.cases ? ` (${count(span.cases - span.timedCases)} more without a readable time)` : ""}. This server mines about {count(budgetEvents)} events.</p>
    <label>Cases started from <input type="date" aria-label="Cases started from" value={from} min={span.first} max={span.last} onChange={event => setFrom(event.target.value)} /></label>
    <label>to <input type="date" aria-label="Cases started until" value={to} min={span.first} max={span.last} onChange={event => setTo(event.target.value)} /></label>
    <p className={over || empty ? "sample-frame-count sample-frame-over" : "sample-frame-count"} role="status">
      {!picked ? "Pick the first and the last day." : empty ? "No case started in this time frame."
        : `${count(picked.ids.size)} cases, ${count(picked.events)} events${over ? `: more than this server mines; pick a shorter time frame.` : "."}`}
    </p>
    <button type="button" className="btn-open" disabled={!picked || over || empty} onClick={() => onOpen({ from, to })}>Open these cases</button>
    {" "}<button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
  </div>;
}
