import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TimeFilterMode } from "../api";
import { useCaseRules } from "../case-rules";
import { useSystemMarks } from "../system-work";
import { useCaseTargets } from "../case-target";
import { shownLogName } from "../opened-log-file";
import { useCompareChoice } from "../compare-choice";
import { downloadBlob } from "../download";
import { exportBaseName } from "../log-csv";
import type { GraphLayout } from "../layout";
import { loadedTraces, useTraces } from "../mine-traces";
import { reportAbout, reportSections, REPORT_SECTIONS, type Report, type ReportSectionId } from "../report";
import { REPORT_CSS, reportBody, reportHtml } from "../report-html";
import { reportDocx } from "../report-docx";
import { pageMap, reportFindingSlices, reportTables, type ReportRequest } from "../report-findings";
import { keepReportWords, reportWords } from "../report-words";
import { mapPicture, pictureBytes } from "../report-pictures";
import { known, SLICED_EVENTS } from "../slices";
import { readStored, writeStored } from "../storage";
import type { MineraExport } from "../types";
import { useWorkingHours } from "../working-hours";
import { FarDatesNote } from "./FarDatesNote";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { wholeFlatCases } from "../flat-cases";
import { useAmountPicks } from "./AmountSelect";
import { useComparison } from "./useComparison";
import { useSliced } from "./useSliced";

/** The sections left out. Round LM-C76: kept in the browser, for every log: next month's report holds what this one does. */
const LEFT_OUT_KEY = "minera.reportLeftOut";
const leftOut = new Set<ReportSectionId>((readStored(LEFT_OUT_KEY) ?? "").split(",").filter((id): id is ReportSectionId => REPORT_SECTIONS.some((section) => section.id === id)));

/** The report in a tree of its own, so it looks as its file does whatever the app's theme and styles. */
function Paper({ report }: { report: Report }) {
  const host = useRef<HTMLDivElement | null>(null);
  const body = useMemo(() => reportBody(report), [report]);
  useLayoutEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${REPORT_CSS}</style>${body}`;
  }, [body]);
  return <div className="report-paper" ref={host} />;
}

/** Prints a page of its own (the browser's dialog also saves it as PDF, named after the report). */
function printReport(report: Report) {
  const frame = document.createElement("iframe");
  frame.title = "Report to print";
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = reportHtml(report);
  const before = document.title;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    document.title = before;
    window.setTimeout(() => frame.remove(), 1000);
  };
  frame.onload = () => {
    const page = frame.contentWindow;
    if (!page) { finish(); return; }
    page.addEventListener("afterprint", finish);
    document.title = report.title;
    page.focus();
    page.print();
  };
  document.body.append(frame);
}

/** Round LM-C65: the log's main findings as one document, to print, send or edit further. */
export function ReportView({ data, layout, viewNote, fonts, filters, allCases, logSpan, stoppedFiltered = false, onKeepPeriod, busy = false, filtered = false, wholeId, titleBefore = null }: {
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
  busy?: boolean;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load), ready = load.status === "ready";
  const [working] = useWorkingHours();
  const [targets] = useCaseTargets(shownLogName(data.dataset)), [rules] = useCaseRules(shownLogName(data.dataset)), [systemMarks] = useSystemMarks(shownLogName(data.dataset));
  const name = exportBaseName(data.dataset, false);
  const kept = reportWords(name);
  const [title, setTitle] = useState<string | null>(kept?.title ?? null);
  const [notes, setNotes] = useState(kept?.notes ?? "");
  useEffect(() => { keepReportWords(name, { title, notes }); }, [name, title, notes]);
  const [off, setOff] = useState<ReadonlySet<ReportSectionId>>(() => new Set(leftOut));
  const toggle = (id: ReportSectionId) => {
    if (leftOut.has(id)) leftOut.delete(id); else leftOut.add(id);
    writeStored(LEFT_OUT_KEY, [...leftOut].join(","));
    setOff(new Set(leftOut));
  };
  const small = useMemo(() => traces.reduce((sum, trace) => sum + trace.events.length, 0) < SLICED_EVENTS, [traces]);
  // The map with the steps that can be read on a page, or (asked for) as the Process map view shows it.
  const [viewMap, setViewMap] = useState(false);
  const fitted = useMemo(() => data.activities.length > 0 ? pageMap(data) : null, [data, fonts]);
  const differs = layout !== null && fitted !== null && (fitted.layout.nodes.length !== layout.nodes.length || fitted.layout.edges.length !== layout.edges.length);
  const drawn = differs && viewMap ? layout : fitted?.layout ?? null, mapNote = differs && viewMap ? viewNote : fitted?.note ?? null;
  const map = useMemo(() => drawn && drawn.nodes.length > 0 ? mapPicture(drawn) : null, [drawn]);
  const allAmounts = filtered ? wholeFlatCases(wholeId)?.amounts : undefined, amountPicks = useAmountPicks();
  const request: ReportRequest = { data, traces, working, logSpan, filters, allCases, stoppedFiltered, map, mapNote, targets, rules, systemMarks, allAmounts };
  const worked = useSliced(() => ready ? reportFindingSlices(request) : known(null),
    [ready, data, traces, working, logSpan?.[0], logSpan?.[1], filters.join("\n"), allCases, stoppedFiltered, map, mapNote, targets, rules, systemMarks, allAmounts, amountPicks], small);
  // Round LM-C66: the filtered cases beside the rest, or what the Compare view was set to.
  const choice = useCompareChoice();
  const { result, overview, pending } = useComparison({ data, traces, ready, filtered, wholeId, choice, lazy: true });
  const findings = useMemo(() => worked && !pending ? { ...worked, comparison: result, overview } : null, [worked, pending, result, overview]);
  const sections = useMemo(() => findings ? reportSections(findings) : null, [findings]);
  const report = useMemo<Report | null>(() => findings && sections ? {
    title: title?.trim() || `${name}: process report`, about: reportAbout(findings, shownLogName(data.dataset), new Date()), notes,
    sections: sections.filter((section) => !off.has(section.id)),
  } : null, [findings, sections, title, notes, off, name, data.dataset]);
  const titleField = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string } | null>(null);
  const file = (title?.trim() || `${name} - process report`).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "process report"; // eslint-disable-line no-control-regex
  const word = async () => {
    if (!report) return;
    setState({ busy: true });
    try {
      downloadBlob(await reportDocx(report, pictureBytes), `${file}.docx`);
      setState(null);
    } catch (cause) {
      setState({ error: `Could not write the Word document: ${cause instanceof Error ? cause.message : String(cause)}` });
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
            {REPORT_SECTIONS.filter(({ id }) => sections.some((section) => section.id === id)).map(({ id, title: words }) => (
              <label key={id}><input type="checkbox" checked={!off.has(id)} onChange={() => toggle(id)} /> {words}</label>
            ))}
            {differs && !off.has("map") && <label title="The map holds the steps that can be read on a page; tick this to take the Process map as you set it there, with its steps and paths">
              <input type="checkbox" checked={viewMap} onChange={() => setViewMap(!viewMap)} /> Map as set on the Process map view</label>}
          </fieldset>
        )}
        <div className="query-actions">
          <button type="button" className="btn-open" disabled={!report || state?.busy} onClick={() => void word()} title="A Word document (.docx) with headings, tables and pictures, to edit or paste from">{state?.busy ? "Writing…" : "Download for Word"}</button>
          <button type="button" className="btn-ghost" disabled={!report} onClick={() => report && printReport(report)} title="Opens the browser's print dialog, which also saves as PDF">Print or save as PDF</button>
          <button type="button" className="btn-ghost" disabled={!report} onClick={() => report && downloadBlob(new Blob([reportHtml(report)], { type: "text/html;charset=utf-8" }), `${file}.html`)} title="One file that opens in any browser">Download as web page</button>
          {findings && report && report.sections.length > 0 && <TableExport copy={false} names={{ excel: "Figures for Excel" }} file={`${file} - figures`} label="the figures behind the report, every row of them"
            tables={() => reportTables(request, findings, new Set(report.sections.map((section) => section.id)))} />}
        </div>
        {state?.error && <p className="pnml-error" role="alert">{state.error}</p>}
      </section>
      {findings?.far && <FarDatesNote far={findings.far} clock={findings.clock} dateOnly={findings.dateOnly} events={data.event_count} onKeep={onKeepPeriod} busy={busy} />}
      {report ? <Paper report={report} />
        : ready ? <p className="empty-note" role="status">Writing the report…</p>
        : <TraceLoadNote load={load} cases={data.trace_count} />}
    </>
  );
}
