// Round LM-C371: the cases of a list from elsewhere (case-list.ts) kept, left out or set beside the others: pasted, or
// read from a file. What the log knows of it is said before anything changes.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { alsoAmong, caseListSlices, drawn, listColumnSlices, listFileText, listReadings, listSentence, listWords, type ListMatch } from "../case-list";
import type { AddedColumn } from "../added-columns";
import { loadedTraces, useTraces } from "../mine-traces";
import { eventsOf } from "../lean-cases";
import { copyText } from "../sheet-export";
import { SLICED_EVENTS } from "../slices";
import type { MineraExport } from "../types";
import { TraceLoadNote } from "./TraceLoadNote";
import { useSliced } from "./useSliced";

const count = (value: number) => value.toLocaleString("en-US");
/** Of those the log does not have, as many are named. */
const NAMED = 8;
/** An auditor's usual sample. */
const SAMPLE = 25;
/** Of a wide sheet as many columns are brought along. */
const MOST_COLUMNS = 12;
/** Typing goes on for as long as this before the list is looked up. */
const PAUSE_MS = 250;

export interface CaseListDialogProps {
  data: MineraExport;
  /** What was pasted where the dialog was asked for. */
  text?: string;
  /** The cases of the whole log, where the filters leave some out. */
  whole?: readonly string[] | null;
  busy?: boolean;
  /** Keeps (or leaves out) what was found; `words`: how the filter calls the cases. */
  onFilter: (match: ListMatch, ids: string[], keep: boolean, words: string) => void;
  onCompare: (ids: string[], words: string) => void;
  /** Keeps cases drawn at random. */
  onDraw: (ids: string[], words: string) => void;
  /** Adds the list's other columns to the cases, and what keeps one from being called so. */
  onAddColumns?: (columns: AddedColumn[]) => void;
  taken: (name: string, made: readonly AddedColumn[]) => boolean;
  /** Takes the filters off. */
  onWhole?: () => void;
  onCancel: () => void;
}

export function CaseListDialog({ data, text: given = "", whole, busy = false, onFilter, onCompare, onDraw, onAddColumns, taken, onWhole, onCancel }: CaseListDialogProps) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const [text, setText] = useState(given), [file, setFile] = useState<{ file: File; text: string } | null>(null);
  const [reading, setReading] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [sample, setSample] = useState(String(SAMPLE)), size = Math.floor(Number(sample)), draws = size >= 1 && size < traces.length;
  const [picked, setPicked] = useState(0), [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement | null>(null), field = useRef<HTMLTextAreaElement | null>(null), title = useId(), asked = useRef<AbortController | null>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    field.current?.focus();
    return () => { asked.current?.abort(); if (previous?.isConnected) previous.focus(); };
  }, []);
  const said = file?.text ?? text, [settled, setSettled] = useState(said);
  useEffect(() => { const timer = setTimeout(() => setSettled(said), PAUSE_MS); return () => clearTimeout(timer); }, [said]);
  const readings = useMemo(() => listReadings(settled, file?.file.name), [settled, file]);
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const matches = useSliced(() => caseListSlices(ready ? traces : [], readings), [traces, ready, readings], small);
  useEffect(() => { setPicked(0); setCopied(false); }, [matches]);
  const [added, setAdded] = useState<readonly string[]>([]);
  useEffect(() => setAdded([]), [settled]);
  const waiting = said !== settled || readings.length > 0 && matches === null;
  const match = matches?.[picked] ?? matches?.[0] ?? null, hidden = useMemo(() => !whole || waiting ? 0 : !match ? Math.max(0, ...readings.map(({ items }) => alsoAmong(items, whole))) : match.target.kind === "case" && match.missing.length ? alsoAmong(match.missing, whole) : 0, [match, readings, waiting, whole]);
  const name = file ? file.file.name.replace(/\.[^.]+$/, "") : null, words = listWords(name);
  const all = match !== null && match.cases.length === traces.length;
  const ids = () => match!.cases.map((index) => traces[index].case_id);

  const pick = async (own: File | undefined) => {
    if (!own) return;
    asked.current?.abort();
    const stop = asked.current = new AbortController();
    setReading(own.name); setProblem(null);
    try {
      const held = await listFileText(own, stop.signal);
      if (!stop.signal.aborted) setFile({ file: own, text: held });
    } catch (error) {
      if (!stop.signal.aborted) setProblem(`${own.name}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (!stop.signal.aborted) setReading(null);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const stops = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), textarea, input, select") ?? []), first = stops[0], last = stops.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  // What the list says of each case, as columns of the log.
  const list = name ? `the list “${name}”` : "a list";
  const offered = useSliced(function* () { return match && onAddColumns && !waiting && !added.length ? (yield* listColumnSlices(match, traces, whole ?? traces.map(({ case_id }) => case_id), list, taken)).slice(0, MOST_COLUMNS) : []; }, [match, traces, whole, waiting, list, taken, added], small) ?? [];
  const quoted = (names: readonly string[]) => names.map((own) => `“${own}”`).join(", ");

  return (
    <div className="palette-veil confirm-veil add-column-veil" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div ref={box} className="confirm-dialog add-column case-list-dialog" role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id={title}>The cases of a list</h2>
        <p>Paste the case numbers, one below the other or as they stand in a mail, or a column or table copied out of Excel. Names of customers, suppliers or other values of a column work as well.</p>
        {file ? <div className="case-list-file"><span><strong>{file.file.name}</strong></span>{" "}<button type="button" className="btn-ghost" onClick={() => { setFile(null); setProblem(null); }}>Take it away</button></div>
          : <textarea ref={field} className="case-list-text" aria-label="The list" rows={7} value={text} spellCheck={false} placeholder={traces.slice(0, 3).map(({ case_id }) => case_id).join("\n")} onChange={(event) => { setText(event.target.value); setProblem(null); }} />}
        <div><label className="btn-ghost stream-file"><input type="file" aria-label="A file with the list" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ""; }} />{file ? "Choose another file" : "Or choose a file (Excel, CSV, text)"}</label></div>
        {problem && <p className="add-column-wrong" role="alert">{problem}</p>}
        {reading ? <p className="add-column-result" role="status">Reading {reading}…</p>
          : !ready ? <TraceLoadNote load={load} cases={data.trace_count} />
          : !said.trim() ? traces.length > 1 && <form className="case-list-draw" onSubmit={(event) => { event.preventDefault(); if (draws && !busy) onDraw(drawn(traces.length, size).map((place) => traces[place].case_id), "cases drawn at random"); }}>
            <label>No list? Look into <input type="number" min={1} max={traces.length - 1} value={sample} onChange={(event) => setSample(event.target.value)} aria-label="How many cases to draw" /> of the {count(traces.length)} cases{whole ? " shown" : ""}</label> <button type="submit" className="btn-ghost" disabled={!draws || busy}>Draw them at random</button></form>
          : waiting ? <p className="add-column-result" role="status">Looking them up…</p>
          : !match && hidden > 0 ? <div className="add-column-result" role="status"><p>None of them is among the cases shown, but {hidden === 1 ? "one is" : `${count(hidden)} are`} in the log: the filters leave {hidden === 1 ? "it" : "them"} out now.{" "}
              {onWhole && <button type="button" className="link-button" disabled={busy} title="Takes the filters off and looks the list up in all cases" onClick={onWhole}>Look in the whole log</button>}</p></div>
          : !match ? <p className="add-column-wrong" role="status">{`Nothing of it is a case of this log, nor a value of its columns. Cases are called “${traces[0]?.case_id ?? ""}” here.`}</p>
          : <div className="add-column-result" role="status">
            <p>{listSentence(match)}{match.repeated > 0 ? ` ${match.repeated === 1 ? "1 line repeats" : `${count(match.repeated)} lines repeat`} another.` : ""}</p>
            {match.missing.length > 0 && <p>Not found: {match.missing.slice(0, NAMED).join(", ")}{match.missing.length > NAMED ? ` and ${count(match.missing.length - NAMED)} more` : ""}.{hidden > 0 ? ` ${hidden === match.missing.length ? hidden === 1 ? "It is" : "They are" : `${count(hidden)} of them ${hidden === 1 ? "is" : "are"}`} in the log, but the filters leave ${hidden === 1 ? "it" : "them"} out now. ` : " "}
              {hidden > 0 && onWhole && <><button type="button" className="link-button" disabled={busy} title="Takes the filters off and looks the list up in all cases" onClick={onWhole}>Look in the whole log</button>{" · "}</>}
              <button type="button" className="link-button" onClick={() => { void copyText(match.missing.join("\n")).then(() => setCopied(true), () => setProblem("The browser does not let Minera copy. Mark the text and copy it by hand.")); }}>{copied ? "Copied" : match.missing.length === 1 ? "Copy it" : `Copy the ${count(match.missing.length)}`}</button></p>}
            {matches!.length > 1 && <label className="case-list-as">Read the list as{" "}
              <select value={matches!.indexOf(match)} onChange={(event) => { setPicked(Number(event.target.value)); setCopied(false); }}>
                {matches!.map((own, at) => <option key={own.target.key} value={at}>{own.target.kind === "case" ? "cases" : `values of “${own.target.label}”`} ({count(own.held)} of {count(own.named)} found)</option>)}</select></label>}
            {added.length > 0 && <p>{quoted(added)} {added.length === 1 ? "is a column" : "are columns"} of these cases now.</p>}
            {offered.length > 0 && <p>The list also has {quoted(offered.map((own) => own.name))}. <button type="button" className="link-button" disabled={busy} title="Each case gets what the list says of it, as a column for tables, filters, Compare and the downloads" onClick={() => { setAdded([...added, ...offered.map((own) => own.name)]); onAddColumns!(offered); }}>Add {offered.length === 1 ? "it" : "them"} to the cases</button></p>}
          </div>}
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          {match && !waiting && all && <span className="case-list-all">These are all the cases shown.</span>}
          <button type="button" className="btn-ghost" disabled={!match || waiting || all} title="These cases beside all others: how long they take, how they end, what kind of cases they are" onClick={() => onCompare(ids(), words)}>Compare with the others</button>
          <button type="button" className="btn-ghost" disabled={!match || waiting || all || busy} onClick={() => onFilter(match!, ids(), false, words)}>Leave them out</button>
          <button type="button" className="btn-open" disabled={!match || waiting || all || busy} onClick={() => onFilter(match!, ids(), true, words)}>{match && !waiting ? `Keep only ${match.cases.length === 1 ? "this case" : `these ${count(match.cases.length)} cases`}` : "Keep only these cases"}</button>
        </div>
      </div>
    </div>
  );
}
