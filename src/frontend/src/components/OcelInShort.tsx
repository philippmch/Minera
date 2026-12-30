import { useEffect, useMemo, useState } from "react";
import { downloadBlob } from "../download";
import { objectTypeColors } from "../object-type-colors";
import type { OcelBetween, OcelInShort as Found, OcelLine, OcelTypeLine } from "../ocel-in-short";
import { AT_ONCE_STEPS, askOcelInShort, stepsToRead, toldBefore, typesToTell, type OcelOpenThen } from "../ocel-in-short-help";
import type { OcelOverview } from "../ocel-overview";
import { ocelFlowPicture, ocelReport } from "../ocel-report";
import { reportDocx } from "../report-docx";
import { pictureBytes } from "../report-pictures";
import { printReport } from "../report-print";
import { VIEWS } from "../tools";
import type { OcelDiscoveryResult } from "../types";
import { withUnits } from "../unit-words";

const Runs = ({ text }: { text: OcelLine }) => <>{text.map((run, place) => typeof run === "string" ? withUnits(run) : <strong key={place}>{withUnits(run.b)}</strong>)}</>;
type Open = (type: string, then?: OcelOpenThen) => void;

/** Round LM-C314: a line, and the way to what it is about: its cases by themselves in their type's log, or the view there with its figures. */
function Line({ line: { text, cases, at }, type, busy, onOpen }: { line: Pick<OcelTypeLine & OcelBetween, "text" | "cases" | "at">; type?: string; busy: boolean; onOpen?: Open }) {
  const view = at && VIEWS.find(({ id }) => id === at.view), of = cases?.type ?? type;
  return <li><Runs text={text} />{" "}
    {onOpen && of !== undefined && (cases ? <button type="button" className="link-button in-short-keep" disabled={busy} title={`Open the ${of} as an event log, filtered to the ${cases.words}. Undo brings the others back.`} onClick={() => onOpen(of, { filters: cases.filters })}>{cases.count === 1 ? "Open that one" : `Open those ${cases.count.toLocaleString("en-US")}`}</button>
      : view && <button type="button" className="link-button in-short-keep" disabled={busy} title={`Open the ${of} as an event log, where ${view.title} has the figures`} onClick={() => onOpen(of, { at })}>{view.title}</button>)}</li>;
}

/**
 * Round LM-C313: what stands out in an object-centric log, above its graph: what its objects wait for where they come
 * together, and of each kind of object what its own log would say first.
 */
export function OcelInShort({ file, result, overview, busy, pending = null, onOpen }: { file: File | null; result: OcelDiscoveryResult; overview: OcelOverview | null; busy: boolean; /** The type a log is being made of. */ pending?: string | null; onOpen?: Open }) {
  // Another model of the same log brings the same types, or none for a while.
  const [of, setOf] = useState<{ file: File; types: ReturnType<typeof typesToTell>; all: string[]; overview: OcelOverview; result: OcelDiscoveryResult } | null>(null);
  useEffect(() => { if (file && overview?.types.length) setOf((now) => now?.file === file ? now : { file, types: typesToTell(overview), all: overview.types.map(({ type }) => type), overview, result }); }, [file, overview, result]);
  const mine = of && of.file === file ? of : null, large = mine !== null && stepsToRead(mine.types) > AT_ONCE_STEPS;
  const [asked, setAsked] = useState<File | null>(null), [found, setFound] = useState<{ file: File; said: Found; done: boolean; failed?: string } | null>(null);
  const [writing, setWriting] = useState<{ file: File; error?: string } | null>(null);
  const wanted = mine !== null && mine.types.length > 0 && (!large || asked === file || toldBefore(mine.file) !== null);
  useEffect(() => {
    if (!wanted || !mine) return;
    const before = toldBefore(mine.file);
    if (before) { setFound({ file: mine.file, said: before, done: true }); return; }
    const controller = new AbortController();
    let said: Found = { between: [], types: [] };
    askOcelInShort(mine.file, mine.types, (now) => { said = now; if (!controller.signal.aborted) setFound({ file: mine.file, said, done: false }); }, controller.signal)
      .then(() => { if (!controller.signal.aborted) setFound({ file: mine.file, said, done: true }); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setFound({ file: mine.file, said, done: true, failed: cause instanceof Error ? cause.message : String(cause) }); });
    return () => controller.abort();
  }, [wanted, mine]);
  const colors = useMemo(() => objectTypeColors(mine?.all ?? []), [mine]);
  if (!mine || !mine.types.length) return null;
  const now = found?.file === file ? found : null, between = now?.said.between ?? [], types = now?.said.types ?? [];
  if (now?.done && !between.length && !types.length && !now.failed) return null;
  const name = mine.file.name.replace(/\.gz$/i, "").replace(/\.(?:jsonocel|xmlocel|sqlite|json|xml|csv)$/i, "");
  const report = () => ocelReport({ name, overview: mine.overview, found: now!.said, picture: ocelFlowPicture(mine.result), written: new Date() });
  const save = async () => {
    setWriting({ file: mine.file });
    try { downloadBlob(await reportDocx(report(), pictureBytes), `${name.replace(/[\\/:*?"<>|]+/g, " ")} - object-centric report.docx`); setWriting(null); }
    catch (cause) { setWriting({ file: mine.file, error: `Could not write the Word document: ${cause instanceof Error ? cause.message : String(cause)}` }); }
  };
  const mineWriting = writing?.file === file ? writing : null;
  return (
    <section className="panel in-short ocel-in-short" aria-label="In short">
      <div className="ocel-in-short-head"><h2>In short</h2>
        {now?.done && <span className="query-actions">
          <button type="button" className="btn-ghost" disabled={mineWriting !== null && !mineWriting.error} title="These lines, the kinds of objects with their figures, how they move and where they wait, as a document" onClick={() => void save()}>{mineWriting && !mineWriting.error ? "Writing…" : "Download as Word"}</button>
          <button type="button" className="btn-ghost" title="The same document to print, or to save as PDF from the print dialog" onClick={() => printReport(report())}>Print or PDF</button></span>}</div>
      {mineWriting?.error && <div className="error-banner" role="alert">{mineWriting.error}</div>}
      {!wanted ? <p><button type="button" className="btn-ghost" onClick={() => setAsked(file)}>Find what stands out</button></p> : <>
        {between.length > 0 && <><h3 className="in-short-part">Where objects come together</h3><ul className="compare-sentences">{between.map((line, place) => <Line key={place} line={line} busy={busy} onOpen={onOpen} />)}</ul></>}
        {types.map(({ type, objects, lines }) => <div key={type} className="ocel-in-short-type">
          <h3 className="in-short-part"><span className="ocel-type-name"><i aria-hidden="true" style={{ background: colors.get(type) }} />{type}</span> <span className="panel-meta">{objects.toLocaleString("en-US")} {objects === 1 ? "case" : "cases"}</span>
            {onOpen && <button type="button" className="link-button" disabled={busy} title={`Open the ${type} as a regular event log, each of them a case: its map, timing, comparison and the other views`} onClick={() => onOpen(type)}>{pending === type ? "Opening…" : "Open as an event log"}</button>}</h3>
          <ul className="compare-sentences">{lines.map((line, place) => <Line key={place} line={line} type={type} busy={busy} onOpen={onOpen} />)}</ul>
        </div>)}
        {!now?.done && <p className="empty-note" role="status">{types.length ? "Looking for what else stands out…" : "Looking for what stands out…"}</p>}
        {now?.failed && <p className="empty-note" role="status">Could not look for {types.length ? "more" : "what stands out"}: {now.failed}</p>}
      </>}
    </section>
  );
}
