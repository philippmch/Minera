// Round LM-C372: an analysis saved for somebody else, and one that came from somebody else (handover.ts).
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { LONGEST_NAME } from "../case-notes";
import { gaveWayWords, LONGEST_MESSAGE, type Handed } from "../handover";

const count = (value: number) => value.toLocaleString("en-US");
const casesIn = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
const noted = (value: number) => `${value === 1 ? "a note" : "notes"} on ${casesIn(value)}`;

const dayTime = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Who saves it and what they say to whoever opens it, asked before the file is written. */
export function SaveAnalysisDialog({ name: known, file, cases, allCases, notes, onSave, onCancel }: {
  name: string; file: string;
  cases: number; /** The cases of the whole log, where the filters leave some out. */ allCases: number | null;
  notes: number;
  onSave: (name: string, message: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(known), [message, setMessage] = useState(""), box = useRef<HTMLFormElement | null>(null), save = useRef<HTMLButtonElement | null>(null), title = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    save.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const stops = Array.from(box.current?.querySelectorAll<HTMLElement>("button, textarea, input") ?? []), first = stops[0], last = stops.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const left = allCases !== null && allCases > cases ? allCases - cases : 0;
  return (
    <div className="palette-veil confirm-veil add-column-veil" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <form ref={box} className="confirm-dialog add-column save-analysis" role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={onKeyDown} onSubmit={(event) => { event.preventDefault(); onSave(name, message); }}>
        <h2 id={title}>Save analysis</h2>
        <p>One file with the log and what you set up on it: its columns, filters, targets and rules{notes ? notes === 1 ? ", the note on a case" : `, the notes on ${casesIn(notes)}` : ""} and the words of your report. Opened in Minera, by you or a colleague, it shows the log as it is now. Opened together with the next export, it sets that one up the same way.</p>
        {left > 0 && <p className="add-column-result">It holds the whole log: the {casesIn(cases)} shown and the {count(left)} the filters leave out.</p>}
        <label className="filters-field"><span className="filters-label">Your name, if it is for somebody else</span>
          <input type="text" value={name} maxLength={LONGEST_NAME} autoComplete="name" onChange={(event) => setName(event.target.value)} /></label>
        <label className="filters-field"><span className="filters-label">A message to them</span>
          <textarea rows={2} value={message} maxLength={LONGEST_MESSAGE} placeholder="What they should look at" onChange={(event) => setMessage(event.target.value)} /></label>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          <button ref={save} type="submit" className="btn-open" title={file}>Save the file</button>
        </div>
      </form>
    </div>
  );
}

/** Whose analysis is open, what they say, and what came of the notes and targets that were here. */
export function AnalysisNotice({ handed, onShow, onTakeBack, onClose }: {
  handed: Handed;
  /** Filters the log to these cases. */
  onShow: (ids: string[], words: string) => void;
  onTakeBack: () => void;
  onClose: () => void;
}) {
  const { own, by, at, message, taken, both, lost, had, with: others = [] } = handed, who = by || "somebody else", news = taken.length + both.length;
  const when = at === null ? "" : ` on ${dayTime(at)}`;
  const from = by ? ` by ${by}` : "";
  return (
    <div className="lifecycle-steps-notice analysis-notice" role="status">
      <p>
        {others.length > 0 ? <>{others.length + 1} saved analyses of this log were put together: {[...others, handed].map((file, index) => <span key={index}>{index > 0 && (index < others.length ? ", " : " and ")}{file.by ? <>that of <strong>{file.by}</strong></> : "one"}{file.at !== null && ` of ${dayTime(file.at)}`}{file.message && <> (<q className="analysis-message">{file.message}</q>)</>}</span>)}. It is set up as the last of them was.</>
          : own ? <>You saved this analysis{when}.</> : by || at !== null ? <>This analysis was saved{by ? <> by <strong>{by}</strong></> : ""}{when}.</> : <>This is a saved analysis.</>}
        {message && !others.length && <> <q className="analysis-message">{message}</q></>}
        {taken.length > 0 && <> It has <strong>{noted(taken.length)}</strong>{had ? taken.length === 1 ? " that is new to you" : " that are new to you" : ""}.</>}
        {both.length > 0 && <> On {casesIn(both.length)} you and {who} both wrote a note: both are kept there.</>}
        {lost && <> In place of your {gaveWayWords(lost)} it shows its own.</>}
      </p>
      <span className="carried-filters-actions">
        {news > 0 && <button type="button" className="lifecycle-steps-action" onClick={() => onShow([...taken, ...both], `cases with a new note${from}`)} title="Filter the log to these cases, to read the notes">Show {news === 1 ? "this case" : `these ${count(news)} cases`}</button>}
        {lost && <button type="button" className="lifecycle-steps-action" onClick={onTakeBack} title={`Puts back your ${gaveWayWords(lost)}; the notes stay`}>Use mine again</button>}
        <button type="button" className="btn-ghost" onClick={onClose}>OK</button>
      </span>
    </div>
  );
}
