// Round LM-C373: who looks into which case, and which are settled (case-review.ts): in an opened case, above the list, and
// the dialog that shares the cases shown out between several people.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { giveCases, MOST_GIVEN, namesIn, peopleOf, progressSentence, reviewOf, reviewProgress, settleCase, sharedOut, useReview, valuesByCase, type CaseReviews } from "../case-review";
import { caseColumnSlices } from "../case-table";
import { LONGEST_NAME } from "../case-notes";
import { myName } from "../handover";
import { eventsOf, firstCell } from "../lean-cases";
import { SLICED_EVENTS } from "../slices";
import type { Trace } from "../types";
import { useSliced } from "./useSliced";

const count = (value: number) => value.toLocaleString("en-US");
const casesIn = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
const UNKEPT = "This browser does not keep it: it is gone when the page is closed. Save the analysis to have it.";

/** In an opened case: settled or not, and whose it is. */
export function CaseReviewControl({ log, id }: { log: string; id: string }) {
  const reviews = useReview(log), { who = "", done = false } = reviews.get(id) ?? {}, [giving, setGiving] = useState(false), [name, setName] = useState(""), [lost, setLost] = useState(false);
  const people = useMemo(() => { const own = myName(), all = peopleOf(reviews); return own && !all.includes(own) ? [...all, own] : all; }, [reviews]), list = useId(), field = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (giving) field.current?.focus(); }, [giving]);
  const give = (to: string) => { setLost(!giveCases(log, new Map([[id, to]]))); setGiving(false); };
  return <div className="case-review">
    <label><input type="checkbox" checked={done} onChange={(event) => setLost(!settleCase(log, id, event.target.checked))} /> Settled</label>
    {giving ? <form onSubmit={(event) => { event.preventDefault(); give(name); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setGiving(false); } }}>
      <label>Who looks into it <input ref={field} type="text" list={list} value={name} maxLength={LONGEST_NAME} onChange={(event) => setName(event.target.value)} /></label>
      <datalist id={list}>{people.map((own) => <option key={own} value={own} />)}</datalist>
      <button type="submit" className="btn-ghost">OK</button>
      {who && <button type="button" className="btn-ghost" onClick={() => give("")}>Nobody</button>}
    </form> : <button type="button" className="btn-ghost" title="Who looks into this case" onClick={() => { setName(who); setGiving(true); }}>{who ? `Given to ${who}` : "Give it to somebody"}</button>}
    {lost && <small role="alert">{UNKEPT}</small>}
  </div>;
}

/** Above the list: how far the cases shown are, and the open ones of each. */
export function CaseReviewLine({ log, ids, words, onFind }: {
  log: string; ids: readonly string[];
  /** What the search calls the two columns here. */
  words: { who: string; settled: string };
  onFind: (query: string) => void;
}) {
  const reviews = useReview(log), progress = useMemo(() => reviewProgress(ids, reviews), [ids, reviews]);
  if (!progress) return null;
  const { cases, settled, shares } = progress, open = cases - settled, quoted = (who: string) => who.includes('"') ? who.replace(/"/g, " ").trim() : `"${who}"`;
  return <p className="case-notes-line case-review-line"><span>{progressSentence(progress)}</span>
    {open > 0 && settled > 0 && <button type="button" className="btn-ghost" title="The cases that are not settled yet" onClick={() => onFind(`${words.settled}: no`)}>Show the {count(open)} still open</button>}
    {shares.filter((share) => share.who && share.settled < share.cases).slice(0, 6).map(({ who, cases: own, settled: done }) => <button key={who} type="button" className="btn-ghost" title={`What ${who} still has to look into`} onClick={() => onFind(`${words.who}: ${quoted(who)} ${words.settled}: no`)}>{who}: {count(own - done)} open</button>)}
  </p>;
}

/** Columns with more values than half of the cases tell nothing that belongs together. */
const mostValues = (cases: number) => cases / 2;

export function ShareOutDialog({ log, traces, all, onDone, onCancel }: {
  log: string;
  /** The cases to share out. */
  traces: readonly Trace[];
  /** Whether these are all the cases shown, and not those a search found. */
  all: boolean;
  onDone: () => void; onCancel: () => void;
}) {
  const reviews = useReview(log), [text, setText] = useState(() => { const own = myName(), people = peopleOf(reviewOf(log)); return (own && !people.includes(own) ? [own, ...people] : people).join(", "); });
  const [column, setColumn] = useState(""), [anew, setAnew] = useState(false), [lost, setLost] = useState(false);
  const box = useRef<HTMLFormElement | null>(null), field = useRef<HTMLTextAreaElement | null>(null), title = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    field.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]), many = traces.length > MOST_GIVEN;
  const ids = useMemo(() => traces.map(({ case_id }) => case_id), [traces]), names = useMemo(() => namesIn(text), [text]);
  const columns = useSliced(function* () {
    if (many) return [];
    const { ownKeys, eventKeys } = yield* caseColumnSlices(traces), found: { key: string; values: string[] }[] = [];
    for (const key of new Set([...ownKeys, ...eventKeys])) {
      const values = yield* valuesByCase(traces, (trace) => trace.attributes?.[key] ?? firstCell(trace, key)), different = new Set(values).size;
      if (different > 1 && different <= mostValues(traces.length)) found.push({ key, values });
    }
    return found;
  }, [traces, many], small) ?? [];
  const together = columns.find(({ key }) => key === column)?.values;
  const held = useMemo(() => countOf(ids, reviews), [ids, reviews]);
  const given = useMemo(() => sharedOut(ids, names, reviews, { anew, ...(together ? { together: (place: number) => together[place] } : {}) }), [ids, names, reviews, anew, together]);
  // What each has to look into afterwards, with what they have now.
  const after = useMemo(() => { const open = new Map(names.map((name) => [name, 0])); for (const id of ids) { const own = reviews.get(id); if (own?.done) continue; const who = given.get(id) ?? own?.who; if (who) open.set(who, (open.get(who) ?? 0) + 1); } return [...open]; }, [ids, names, reviews, given]);
  const put = (cases: ReadonlyMap<string, string>) => { if (giveCases(log, cases)) onDone(); else setLost(true); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const stops = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), textarea, input, select") ?? []), first = stops[0], last = stops.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  return (
    <div className="palette-veil confirm-veil add-column-veil" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <form ref={box} className="confirm-dialog add-column share-out" role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={onKeyDown} onSubmit={(event) => { event.preventDefault(); if (given.size) put(given); }}>
        <h2 id={title}>Who looks into which case</h2>
        <p>Shares out {all ? "the cases shown" : "the cases your search found"}, {casesIn(traces.length)}. Each then has a name in the list, in “Cases as Excel” and in the analysis you save for your colleagues.</p>
        {many ? <p className="add-column-wrong" role="alert">That is more than {count(MOST_GIVEN)} cases at once. Filter or search for those somebody should look into first.</p> : <>
          <label className="filters-field"><span className="filters-label">Names, with a comma between them</span>
            <textarea ref={field} rows={2} value={text} placeholder="Ana Lopez, Bo Chen" onChange={(event) => setText(event.target.value)} /></label>
          {columns.length > 0 && <label className="filters-field"><span className="filters-label">Which cases stay together</span>
            <select value={column} onChange={(event) => setColumn(event.target.value)}><option value="">None: everybody gets as many</option>{columns.map(({ key }) => <option key={key} value={key}>All of one {key.replace(/^case:/, "")} go to one person</option>)}</select></label>}
          {held.given > 0 && <label className="share-out-anew"><input type="checkbox" checked={anew} onChange={(event) => setAnew(event.target.checked)} /> Also share out again the {held.given === 1 ? "one" : count(held.given)} somebody has already</label>}
          <p className="add-column-result" role="status">{!names.length ? "Write who should look into them." : !given.size ? held.settled === traces.length ? "All of them are settled." : "Somebody has each of them already." : <>{after.map(([who, cases]) => `${who} ${count(cases)}`).join(", ")}.{held.settled > 0 && ` The ${held.settled === 1 ? "one that is settled stays" : `${count(held.settled)} that are settled stay`} as they are.`.replace("stays as they are", "stays as it is")}</>}</p>
        </>}
        {lost && <p className="add-column-wrong" role="alert">{UNKEPT}</p>}
        <div className="confirm-actions">
          {held.any > 0 && !many && <button type="button" className="btn-ghost share-out-clear" onClick={() => put(new Map(ids.filter((id) => reviews.get(id)?.who).map((id) => [id, ""])))}>Take all names off</button>}
          <button type="button" className="btn-ghost" onClick={onCancel}>{lost ? "Close" : "Cancel"}</button>
          <button type="submit" className="btn-open" disabled={!given.size || many || lost}>Share out {casesIn(given.size)}</button>
        </div>
      </form>
    </div>
  );
}
function countOf(ids: readonly string[], reviews: CaseReviews): { given: number; settled: number; any: number } {
  let given = 0, settled = 0, any = 0;
  for (const id of ids) { const own = reviews.get(id); if (own?.who) any++; if (own?.done) settled++; else if (own?.who) given++; }
  return { given, settled, any };
}
