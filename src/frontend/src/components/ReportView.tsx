import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TimeFilterMode } from "../api";
import { smallBeside, wholeFlatCases } from "../flat-cases";
import { shownLogName } from "../opened-log-file";
import type { OverdueRows } from "../overdue-rows";
import { downloadBlob } from "../download";
import { figuresCover, sheetWords } from "../workbook-cover";
import { heldBeside } from "../held-beside";
import { processesSection } from "../each-process";
import { exportBaseName } from "../log-csv";
import type { GraphLayout } from "../layout";
import { loadedTraces, useTraces } from "../mine-traces";
import { firstSections, inShort, inShortSoFar, inShortSoon, reportAbout, reportSections, REPORT_SECTIONS, type Report, type ReportFindings, type ReportSection, type ReportSectionId, type SummaryItem } from "../report";
import { partAsked } from "../report-part";
import { REPORT_CSS, reportBody, reportHtml } from "../report-html";
import { printReport } from "../report-print";
import { crossSheets, tableTitle } from "../cross-table";
import { ownTablesSection, SLIDE_PERIODS, withOwnTables } from "../own-tables-report";
import { useOwnTables } from "../own-tables";
import { reportDocx } from "../report-docx";
import { reportPptx } from "../report-pptx";
import { tooManySteps } from "../finding-help";
import { pageMap, reportTableSlices, slideMap } from "../report-findings";
import { keepReportWords, reportWords } from "../report-words";
import { mapPicture, pictureBytes } from "../report-pictures";
import { SLICED_EVENTS } from "../slices";
import { readStored, writeStored } from "../storage";
import type { MineraExport } from "../types";
import { FarDatesNote } from "./FarDatesNote";
import { ReportTemplates, useReportTemplates } from "./ReportTemplates";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { TooManySteps } from "./TooManySteps";
import { useEachProcess } from "./EachProcess";
import { useUsualWay } from "./useUsualWay";
import { withSection, type CheckRequests } from "../usual-way";
import { useGroupsSection } from "./useGroupsSection";
import { useReportFindings } from "./useReportFindings";
import { answerSlices, useCrossTables, useTables } from "./useTables";
import { eventsOf } from "../lean-cases";

/** The sections left out. Round LM-C76: kept in the browser, for every log: next month's report holds what this one does. */
const LEFT_OUT_KEY = "minera.reportLeftOut";
const leftOut = new Set<ReportSectionId>((readStored(LEFT_OUT_KEY) ?? "").split(",").filter((id): id is ReportSectionId => REPORT_SECTIONS.some((section) => section.id === id)));

/** The report in a tree of its own, so it looks as its file does whatever the app's theme and styles. */
function Paper({ report, at: asked = null, onAt }: { report: Report; /** Round SN: the title of the part to go to, once it is there. */ at?: string | null; onAt?: () => void }) {
  const host = useRef<HTMLDivElement | null>(null);
  const headings = () => [...host.current!.shadowRoot!.querySelectorAll("h2")];
  const body = useMemo(() => reportBody(report), [report]);
  useLayoutEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    // Round ND: the section being read stays where it is when the rest of the report joins it.
    const read = headings().filter((heading) => heading.getBoundingClientRect().top < 100).at(-1), at = read?.getBoundingClientRect().top ?? 0;
    root.innerHTML = `<style>${REPORT_CSS}</style>${body}`;
    const same = read && headings().find((heading) => heading.textContent === read.textContent);
    if (same) window.scrollBy(0, same.getBoundingClientRect().top - at);
  }, [body]);
  useLayoutEffect(() => {
    const heading = asked === null ? undefined : headings().find((one) => one.textContent === asked);
    if (!heading) return;
    // Below the bar that stays at the top of the page, which is higher on a phone.
    heading.style.scrollMarginTop = window.innerWidth <= 900 ? "94px" : "46px";
    heading.scrollIntoView?.({ block: "start" });
    onAt?.();
  }, [asked, body]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="report-paper" ref={host} />;
}

/** Round LM-C65: the log's main findings as one document, to print, send or edit further. */
export function ReportView({ data, layout, viewNote, fonts, filters, allCases, logSpan, stoppedFiltered = false, onKeepPeriod, onKeepCases, busy = false, filtered = false, wholeId, titleBefore = null, onShowTables, rowsOverdue, checks = null, at = null, onAt }: {
  data: MineraExport;
  /** The process map as its view shows it. */
  layout: GraphLayout | null;
  /** What that map leaves off, in words. */
  viewNote: string | null;
  /** Whether the display fonts are there (boxes are as wide as their names). */
  fonts: boolean;
  filters: readonly string[];
  allCases: number | null;
  /** Round LM-C66: the cases are a filtered part of the log `wholeId` names: compared with the rest of it. */
  filtered?: boolean;
  wholeId?: string;
  /** Round LM-C77: the title typed for the report on the export before this one, offered for this one's. */
  titleBefore?: { log: string; title: string } | null;
  logSpan?: readonly [number, number] | null;
  stoppedFiltered?: boolean;
  /** Keep only the events of a time frame (leaves out dates far from all the others). */
  onKeepPeriod?: (from: string, to: string, mode: TimeFilterMode) => void;
  /** Round QY: filters the log to these cases; `text` names them. */
  onKeepCases?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
  /** Opens the Tables view, where a table of one's own is made and added to the report. */
  onShowTables?: () => void;
  /** Round LM-C298: rows without a time whose day has passed (overdue-rows.ts). */
  rowsOverdue?: OverdueRows | null;
  /** Round SN: the part of the report it was opened for, the first of these that is there; `onAt` once it is in sight. */
  at?: readonly ReportSectionId[] | null;
  onAt?: () => void;
  /** Round QK: asks the server which cases leave the usual way; none for an analysis without its log. */
  checks?: CheckRequests | null;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load), ready = load.status === "ready";
  const name = exportBaseName(data.dataset, false);
  const kept = reportWords(name);
  const [title, setTitle] = useState<string | null>(kept?.title ?? null);
  const [notes, setNotes] = useState(kept?.notes ?? "");
  useEffect(() => { keepReportWords(name, { title, notes }); }, [name, title, notes]);
  const [off, setOff] = useState<ReadonlySet<ReportSectionId>>(() => new Set(leftOut));
  /** Round LM-C272: the sections a log has only for who asks for them, and those asked for. */
  const [asked, setAsked] = useState<ReadonlySet<ReportSectionId>>(new Set());
  const isOff = ({ id, asked: only }: Pick<ReportSection, "id" | "asked">) => only ? !asked.has(id) : off.has(id);
  const toggle = (id: ReportSectionId) => {
    if (sections?.some((section) => section.id === id && section.asked)) { setAsked((before) => { const after = new Set(before); if (!after.delete(id)) after.add(id); return after; }); return; }
    if (leftOut.has(id)) leftOut.delete(id); else leftOut.add(id);
    writeStored(LEFT_OUT_KEY, [...leftOut].join(","));
    setOff(new Set(leftOut));
  };
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]) && smallBeside(filtered ? wholeFlatCases(wholeId) : null);
  // The map with the steps that can be read on a page, or (asked for) as the Process map view shows it.
  const [viewMap, setViewMap] = useState(false);
  const fitted = useMemo(() => data.activities.length > 0 ? pageMap(data) : null, [data, fonts]);
  const differs = layout !== null && fitted !== null && (Boolean(layout.across) || fitted.layout.nodes.length !== layout.nodes.length || fitted.layout.edges.length !== layout.edges.length);
  const drawn = differs && viewMap ? layout : fitted?.layout ?? null, mapNote = differs && viewMap ? viewNote : fitted?.note ?? null;
  const map = useMemo(() => drawn && drawn.nodes.length > 0 ? mapPicture(drawn) : null, [drawn]);
  const { request, first, each, beside, findings } = useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map, mapNote, small, begins: !small, lines: !small, rowsOverdue });
  // Round LM-C230: the tables of one's own; nothing of them is worked out where none is kept.
  const [ownTables] = useOwnTables(shownLogName(data.dataset)), tables = useTables({ data, traces, ready, filtered, wholeId, needed: ownTables.length > 0, steps: ownTables.some(({ count }) => count === "steps") });
  const answers = useCrossTables(tables, ownTables, true), waiting = ownTables.length > 0 && !answers;
  const own = useMemo(() => answers ? ownTablesSection(answers, tables.duration) : null, [answers, tables.duration]);
  const many = tooManySteps(data);
  // Round QW: which cases of a later export are unusual, where that was asked.
  const held = filtered ? null : heldBeside(data.dataset, data.trace_count);
  const usual = useUsualWay({ data, requests: many ? null : checks, traces, ready, logEnd: logSpan?.[1] ?? null, span: logSpan, clock: findings?.clock ?? null, small });
  // Round QM: the groups of Clustering.
  const groups = useGroupsSection({ data, available: checks !== null && !many, traces, ready, small }), asking = [usual, groups];
  // Round SP: what is only so in one of the log's processes, where it holds several; nothing waits for it that leaves it out.
  const perProcess = useEachProcess(request, findings !== null && !many && Boolean(findings.kindWays) && !off.has("processes"));
  const alone = useMemo(() => { if (!perProcess?.done || !findings) return null; const { shown, besides } = inShort(findings); return processesSection(perProcess.found, [...shown, ...besides]); }, [perProcess, findings]);
  const looking = perProcess !== null && !perProcess.done && !off.has("processes");
  const sections = useMemo(() => findings && !waiting ? withSection(withSection(withSection(withSection(withOwnTables(many ? firstSections(findings) : reportSections(findings), own), alone), usual.section), groups.section), held?.section ?? null) : null, [held, findings, many, waiting, own, alone, usual.section, groups.section]);
  const written = (from: ReportFindings, all: readonly ReportSection[]): Report => ({
    title: title?.trim() || `${name}: process report`, about: reportAbout(from, shownLogName(data.dataset), new Date()), notes,
    sections: all.filter((section) => !isOff(section)),
  });
  const report = useMemo<Report | null>(() => findings && sections ? written(findings, sections) : null, [findings, sections, title, notes, off, asked, name, data.dataset]); // eslint-disable-line react-hooks/exhaustive-deps
  // Round ND: what is known at once on a big log, while the rest is worked out.
  // Round SB: and below its figures the lines of "In short" as they are found: 1.1 million repairs showed nothing new from second 3 to second 15.
  const linesBefore = useRef<readonly SummaryItem[]>([]);
  const lines = useMemo(() => {
    const now = !first || report ? [] : each && beside !== undefined ? inShortSoFar({ ...each, ...beside, filters }, linesBefore.current) : first.complete && beside === null ? inShortSoon(first) : [];
    return JSON.stringify(now.map(({ text }) => text)) === JSON.stringify(linesBefore.current.map(({ text }) => text)) ? linesBefore.current : linesBefore.current = now;
  }, [first, each, beside, report, filters.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const begun = useMemo<Report | null>(() => first && !report ? written(first, firstSections(first, lines)) : null, [first, lines, report, title, notes, off, asked, name, data.dataset]); // eslint-disable-line react-hooks/exhaustive-deps
  // Round SN: whoever asks for a part of the report gets it, also where it was left out before; who scrolls or types meanwhile stays where they are.
  const goal = partAsked(at, sections);
  useEffect(() => { if (at && sections) if (!goal) onAt?.(); else if (isOff(goal)) toggle(goal.id); }, [at, sections]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!at || !onAt) return;
    const moved = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const kind of moved) window.addEventListener(kind, onAt, { passive: true });
    return () => { for (const kind of moved) window.removeEventListener(kind, onAt); };
  }, [at, onAt]);
  const titleField = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<{ busy?: "docx" | "pptx"; error?: string } | null>(null);
  const [templates, setTemplates] = useReportTemplates();
  /** The report is not whole while a section asked for is being worked out. */
  const unready = !report || looking || asking.some(({ waiting: still }) => still);
  const file = (title?.trim() || `${name} - process report`).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "process report"; // eslint-disable-line no-control-regex
  /** Round LM-C230: a slide is wide and low: it shows a map of its own, unless the one set on the Process map was asked for. */
  const forSlides = (): Report => {
    const has = (part: ReportSectionId) => report!.sections.some(({ id }) => id === part), wide = findings && has("map") && !(differs && viewMap) && data.activities.length ? slideMap(data) : null;
    const instead = [wide && reportSections({ ...findings!, map: mapPicture(wide.layout), mapNote: wide.note }).find(({ id }) => id === "map"), answers && ownTablesSection(answers, tables.duration, SLIDE_PERIODS)];
    return { ...report!, sections: report!.sections.map((item) => instead.find((other) => other?.id === item.id) ?? item) };
  };
  const write = async (kind: "docx" | "pptx") => {
    if (!report) return;
    setState({ busy: kind });
    try {
      downloadBlob(await (kind === "docx" ? reportDocx(report, pictureBytes, templates.docx) : reportPptx(forSlides(), pictureBytes, templates.pptx)), `${file}.${kind}`);
      setState(null);
    } catch (cause) {
      setState({ error: `Could not write the ${kind === "docx" ? "Word document" : "PowerPoint presentation"}: ${cause instanceof Error ? cause.message : String(cause)}` });
    }
  };
  return (
    <>
      <section className="panel report-controls reveal" aria-label="What the report holds">
        <div className="report-fields">
          <div className="report-title">
            <label className="filters-field"><span className="filters-label">Title</span>
              <input type="text" ref={titleField} value={title ?? ""} placeholder={`${name}: process report`} onChange={(event) => setTitle(event.target.value)} /></label>
            {titleBefore && !title?.trim() && <button type="button" className="link-button" title={`The title of the report on ${titleBefore.log}`} onClick={() => { setTitle(titleBefore.title); titleField.current?.focus(); }}>Use “{titleBefore.title}” again</button>}
          </div>
          <label className="filters-field"><span className="filters-label">Your notes (shown under the title)</span>
            <textarea rows={3} value={notes} placeholder="What this is about, what you conclude, what should happen next" onChange={(event) => setNotes(event.target.value)} /></label>
        </div>
        {sections && (
          <fieldset className="report-sections">
            <legend className="filters-label">Include</legend>
            {REPORT_SECTIONS.map(({ id }) => {
              if (id === "usual") return usual.title && <label key={id} title="Checks every case against the way most of them go, and says what the others do instead and since when"><input type="checkbox" checked={usual.wanted} onChange={() => usual.onWanted(!usual.wanted)} /> {usual.title}</label>;
              if (id === "groups") return groups.title && <label key={id} title="Puts cases with similar steps and values together, and says what sets each group apart: the groups Clustering shows"><input type="checkbox" checked={groups.wanted} onChange={() => groups.onWanted(!groups.wanted)} /> {groups.title}</label>;
              // Left out, it is not worked out either, and is offered all the same.
              if (id === "processes" && off.has(id) && findings?.kindWays && !many) return <label key={id} title="What is only so in one of the processes in this log"><input type="checkbox" checked={false} onChange={() => toggle(id)} /> {REPORT_SECTIONS.find((section) => section.id === id)!.title}</label>;
              const section = sections.find((item) => item.id === id);
              return section && <label key={id}><input type="checkbox" checked={!isOff(section)} onChange={() => toggle(id)} /> {section.title}</label>;
            })}
            {differs && report?.sections.some(({ id }) => id === "map") && <label title="The map holds the steps that can be read on a page; tick this to take the Process map as you set it there, with its steps and paths">
              <input type="checkbox" checked={viewMap} onChange={() => setViewMap(!viewMap)} /> Map as set on the Process map view</label>}
          </fieldset>
        )}
        {held && held.ids.length > 0 && onKeepCases && <p className="filters-hint"><strong>{held.ids.length.toLocaleString("en-US")} {held.ids.length === 1 ? "case" : "cases"}</strong> of this log {held.ids.length === 1 ? "is" : "are"} unusual beside {held.against}. <button type="button" className="link-button" disabled={busy} onClick={() => onKeepCases([...held.ids], true, `cases unusual beside ${held.against}`)} title="Filter the log to these cases, on every view">Keep only {held.ids.length === 1 ? "this case" : "these cases"}</button></p>}
        {sections && !own && onShowTables && <p className="filters-hint">A table of your own, such as cases by month and region, can go into the report too: make it in <button type="button" className="link-button" onClick={onShowTables}>Tables</button> and choose “Keep it in the report” there.</p>}
        <div className="query-actions">
          <button type="button" className="btn-open" disabled={unready || Boolean(state?.busy)} onClick={() => void write("docx")} title="A Word document (.docx) with headings, tables and charts, to edit or paste from">{state?.busy === "docx" ? "Writing…" : "Download for Word"}</button>
          <button type="button" className="btn-ghost" disabled={unready || Boolean(state?.busy)} onClick={() => void write("pptx")} title="A presentation (.pptx) with a slide for each part of the report: its tables, lists, charts, titles and the boxes and arrows of the process map can be edited">{state?.busy === "pptx" ? "Writing…" : "Download for PowerPoint"}</button>
          <button type="button" className="btn-ghost" disabled={unready} onClick={() => report && printReport(report)} title="Opens the browser's print dialog, which also saves as PDF">Print or save as PDF</button>
          <button type="button" className="btn-ghost" disabled={unready} onClick={() => report && downloadBlob(new Blob([reportHtml(report)], { type: "text/html;charset=utf-8" }), `${file}.html`)} title="One file that opens in any browser">Download as web page</button>
          {findings && report && !unready && report.sections.length > 0 && <TableExport copy={false} names={{ excel: "Figures for Excel" }} file={`${file} - figures`} label="the figures behind the report, every row of them" cover={(tables) => figuresCover(report, tables, findings.workingHours)}
            tables={function* () {
              const sheets = yield* reportTableSlices(request, findings, new Set(report.sections.map((section) => section.id)));
              const all = own && !off.has("tables") ? yield* answerSlices(tables, ownTables) : null;
              return [...[...sheets, ...asking.flatMap(({ tables: own }) => own)].map((sheet) => ({ ...sheet, about: sheetWords(sheet) })), ...(all ?? []).flatMap(({ cross }) => cross ? crossSheets(cross, tables.schedule !== null).slice(0, cross.change && !cross.figures ? 2 : 1).map((sheet, at) => ({ ...sheet, name: at ? `Change: ${tableTitle(cross)}` : tableTitle(cross), about: `A table of your own: ${tableTitle(cross)}${at ? ", the change" : ""}` })) : [])];
            }} />}
        </div>
        {looking && report && <p className="filters-hint" role="status">Looking at each process by itself… The report can be downloaded once it is done. <button type="button" className="link-button" onClick={() => toggle("processes")}>Leave this out</button></p>}
        {usual.waiting && report && <p className="filters-hint" role="status">Checking the cases against {usual.title === "Cases against the model" ? "the model" : "the usual way"}… The report can be downloaded once it is done.</p>}
        {groups.waiting && report && <p className="filters-hint" role="status">Grouping the cases… The report can be downloaded once it is done.</p>}
        {asking.map(({ title: of, error }) => error && <p key={of} className="pnml-error" role="alert">“{of}” is missing: {error}</p>)}
        {state?.error && <p className="pnml-error" role="alert">{state.error}</p>}
        <ReportTemplates templates={templates} onChange={setTemplates} />
      </section>
      {findings?.far && <FarDatesNote far={findings.far} clock={findings.clock} dateOnly={findings.dateOnly} events={data.event_count} onKeep={onKeepPeriod} busy={busy} />}
      {!ready ? <TraceLoadNote load={load} cases={data.trace_count} />
        : !report && <p className="empty-note" role="status">{at ? `Writing the report… It opens at ${at.includes("tables") ? "your tables" : "your comparison"} as soon as that is there.` : begun ? "Writing the rest of the report…" : "Writing the report…"}</p>}
      {report && many && <TooManySteps data={data} />}
      {(report ?? begun) && <Paper report={(report ?? begun)!} at={goal && !isOff(goal) ? goal.title : null} onAt={onAt} />}
    </>
  );
}
