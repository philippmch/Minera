import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TimeFilterMode } from "../api";
import { smallBeside, wholeFlatCases } from "../flat-cases";
import { shownLogName } from "../opened-log-file";
import type { OverdueRows } from "../overdue-rows";
import { downloadBlob } from "../download";
import { figuresCover, sheetWords } from "../workbook-cover";
import { heldBeside } from "../held-beside";
import { exportBaseName } from "../log-csv";
import type { GraphLayout } from "../layout";
import { loadedTraces, useTraces } from "../mine-traces";
import { firstSections, readingNote, reportAbout, reportSections, REPORT_SECTIONS, type Report, type ReportFindings, type ReportSection, type ReportSectionId } from "../report";
import { REPORT_CSS, reportBody, reportHtml } from "../report-html";
import { printReport } from "../report-print";
import { caseNamer, coverIn, guessedNoun, keepNoun, keptNoun, nounFrom, reportIn, sheetIn } from "../case-noun";
import { crossSheets, tableTitle } from "../cross-table";
import { ownTablesSection, SLIDE_PERIODS, withOwnTables } from "../own-tables-report";
import { useOwnTables } from "../own-tables";
import { noteAuthors, useCaseNotes, useNoteMarks } from "../case-notes";
import { myName } from "../handover";
import { useReview } from "../case-review";
import { caseNotesSection } from "../case-notes-report";
import { reportDocx } from "../report-docx";
import { reportPptx } from "../report-pptx";
import { tooManySteps } from "../finding-help";
import { pageMap, reportTableSlices, slideMap } from "../report-findings";
import { keepReportWords, reportWords } from "../report-words";
import { mapPicture, pictureBytes } from "../report-pictures";
import { shortReportOf } from "../short-slides";
import { SLICED_EVENTS } from "../slices";
import { readStored, writeStored } from "../storage";
import type { MineraExport } from "../types";
import { FarDatesNote } from "./FarDatesNote";
import { ReportTemplates, useReportTemplates } from "./ReportTemplates";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { TooManySteps } from "./TooManySteps";
import { useUsualWay } from "./useUsualWay";
import { useRemediesSince } from "./useRemediesSince";
import { useRemedyEffects } from "./useRemedyEffects";
import { useGroupings } from "./useGroupings";
import { remedyKey, useRemedies, type Remedy } from "../remedies";
import { sinceBlocks, sinceSheet } from "../remedy-since-report";
import { remediesSection, remediesSheet } from "../remedies-report";
import { logDateOnly } from "../attribute-breakdown";
import { withSection, type CheckRequests } from "../usual-way";
import { useGroupsSection } from "./useGroupsSection";
import { useReportFindings } from "./useReportFindings";
import { answerSlices, useCrossTables, useTables } from "./useTables";
import { eventsOf } from "../lean-cases";

/** The sections left out. Round LM-C76: kept in the browser, for every log: next month's report holds what this one does. */
const LEFT_OUT_KEY = "minera.reportLeftOut";
const leftOut = new Set<ReportSectionId>((readStored(LEFT_OUT_KEY) ?? "").split(",").filter((id): id is ReportSectionId => REPORT_SECTIONS.some((section) => section.id === id)));

/** The report in a tree of its own, so it looks as its file does whatever the app's theme and styles. */
function Paper({ report }: { report: Report }) {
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
  return <div className="report-paper" ref={host} />;
}

const NO_REMEDIES: readonly Remedy[] = [];
/** Round LM-C65: the log's main findings as one document, to print, send or edit further. */
export function ReportView({ data, layout, viewNote, fonts, filters, allCases, logSpan, stoppedFiltered = false, onKeepPeriod, onKeepCases, busy = false, filtered = false, wholeId, titleBefore = null, onShowTables, onShowRemedies, rowsOverdue, checks = null, caseColumn }: {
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
  onShowRemedies?: () => void;
  /** Round LM-C298: rows without a time whose day has passed (overdue-rows.ts). */
  rowsOverdue?: OverdueRows | null;
  /** Round QK: asks the server which cases leave the usual way; none for an analysis without its log. */
  checks?: CheckRequests | null;
  /** Round LM-C380: the column the cases were read from, which mostly says what they are. */
  caseColumn?: string;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load), ready = load.status === "ready";
  const name = exportBaseName(data.dataset, false);
  const kept = reportWords(name);
  const [title, setTitle] = useState<string | null>(kept?.title ?? null);
  const [notes, setNotes] = useState(kept?.notes ?? "");
  /** Round LM-C380: what one case is called; null as long as nothing was typed. */
  const [caseName, setCaseName] = useState<string | null>(kept?.caseName ?? null), called = caseName ?? keptNoun(caseColumn) ?? guessedNoun(caseColumn) ?? "", noun = useMemo(() => nounFrom(called), [called]);
  useEffect(() => { keepReportWords(name, { title, notes, ...(caseName !== null ? { caseName } : {}) }); }, [name, title, notes, caseName]);
  const say = useMemo(() => {
    if (!noun) return null;
    const names = new Set([...data.activities.map((activity) => activity.name), ...(data.resources?.resources ?? []).map((resource) => resource.name), ...(caseColumn ? [caseColumn] : [])]);
    // The columns a log has stand in its first cases.
    for (const { attributes, events } of traces.slice(0, 200)) { for (const key in attributes) names.add(key.replace(/^case:/, "")); for (const event of events.slice(0, 50)) for (const key in event.attributes) names.add(key); }
    return caseNamer(noun, names);
  }, [noun, data, traces, caseColumn]);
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
  const { request, first, findings } = useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map, mapNote, small, begins: !small, rowsOverdue });
  // Round LM-C230: the tables of one's own; nothing of them is worked out where none is kept.
  const [ownTables] = useOwnTables(shownLogName(data.dataset)), tables = useTables({ data, traces, ready, filtered, wholeId, needed: ownTables.length > 0, steps: ownTables.some(({ count }) => count === "steps") });
  const answers = useCrossTables(tables, ownTables, true), waiting = ownTables.length > 0 && !answers;
  const own = useMemo(() => answers ? ownTablesSection(answers, tables.duration) : null, [answers, tables.duration]);
  const many = tooManySteps(data);
  // Round QW: which cases of a later export are unusual, where that was asked.
  const held = filtered ? null : heldBeside(data.dataset, data.trace_count);
  const usual = useUsualWay({ data, requests: many ? null : checks, traces, ready, logEnd: logSpan?.[1] ?? null, clock: findings?.clock ?? null, small });
  // Round QM: the groups of Clustering.
  const groups = useGroupsSection({ data, available: checks !== null && !many, traces, ready, small }), asking = [usual, groups];
  // Round LM-C376: what the changes ticked under "What would help" would bring.
  const [remedies] = useRemedies(shownLogName(data.dataset)), meant = remedies.length > 0 && !many, cases = useGroupings({ data, traces, ready, filtered, wholeId, needed: ready && meant, listed: false, since: null });
  const onlyDays = useMemo(() => ready && meant && logDateOnly(traces, cases.clock), [ready, meant, traces, cases.clock]), { basis, each: changes, all: changed } = useRemedyEffects(cases, { together: remedies, days: onlyDays }), since = useRemediesSince(cases, basis, meant ? remedies : NO_REMEDIES);
  const unchanged = meant && !(changes && changed && since), remedied = useMemo(() => meant && changes && changed ? { remedies: changed.remedies, each: changes, all: changed.told, keyOf: remedyKey, schedule: cases.schedule } : null, [meant, changes, changed, cases.schedule]);
  // Round LM-C377: and first whether what was proposed with an earlier export has come about.
  const sinceTold = { name: shownLogName(data.dataset), clock: cases.clock, schedule: cases.schedule };
  const remediesPart = useMemo(() => remedied && since && remediesSection({ ...remedied, duration: cases.duration }, since.flatMap((told) => sinceBlocks({ ...sinceTold, told, duration: cases.duration, filtered }))), [remedied, since, cases.duration, filtered]); // eslint-disable-line react-hooks/exhaustive-deps
  const noted = useCaseNotes(shownLogName(data.dataset)), noteMarks = useNoteMarks(shownLogName(data.dataset)), reviews = useReview(shownLogName(data.dataset)), notesPart = useMemo(() => ready ? caseNotesSection(noted, traces, tables.duration, tables.schedule?.measure, noteAuthors({ notes: noted, marks: noteMarks }, myName()), reviews) : null, [noted, noteMarks, reviews, ready, traces, tables.duration, tables.schedule]);
  const sections = useMemo(() => findings && !waiting && !unchanged ? withSection(withSection(withSection(withSection(withSection(withOwnTables(many ? firstSections(findings) : reportSections(findings), own), usual.section), groups.section), held?.section ?? null), notesPart), remediesPart) : null, [remediesPart, unchanged, notesPart, held, findings, many, waiting, own, usual.section, groups.section]);
  const written = (from: ReportFindings, all: readonly ReportSection[]): Report => ({
    title: title?.trim() || `${name}: process report`, about: reportAbout(from, shownLogName(data.dataset), new Date()), notes,
    sections: all.filter((section) => !isOff(section)).map((section) => readingNote(section, from, caseColumn?.trim().toLowerCase() === noun?.one.toLowerCase() ? undefined : caseColumn)),
  });
  const report = useMemo<Report | null>(() => findings && sections ? written(findings, sections) : null, [findings, sections, title, notes, off, asked, name, data.dataset, called, caseColumn]); // eslint-disable-line react-hooks/exhaustive-deps
  // Round ND: what is known at once on a big log, while the rest is worked out.
  const begun = useMemo<Report | null>(() => first && !report ? written(first, firstSections(first)) : null, [first, report, title, notes, off, asked, name, data.dataset, called, caseColumn]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => { const now = report ?? begun; return now && reportIn(now, say); }, [report, begun, say]);
  const titleField = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<{ busy?: "docx" | "pptx" | "short"; error?: string } | null>(null);
  const [templates, setTemplates] = useReportTemplates();
  /** The report is not whole while a section asked for is being worked out. */
  const unready = !report || asking.some(({ waiting: still }) => still);
  const file = (title?.trim() || `${name} - process report`).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "process report"; // eslint-disable-line no-control-regex
  /** Round LM-C230: a slide is wide and low: it shows a map of its own, unless the one set on the Process map was asked for. */
  const forSlides = (): Report => {
    const has = (part: ReportSectionId) => report!.sections.some(({ id }) => id === part), wide = findings && has("map") && !(differs && viewMap) && data.activities.length ? slideMap(data) : null;
    const instead = [wide && reportSections({ ...findings!, map: mapPicture(wide.layout), mapNote: wide.note }).find(({ id }) => id === "map"), answers && ownTablesSection(answers, tables.duration, SLIDE_PERIODS)];
    return { ...report!, sections: report!.sections.map((item) => instead.find((other) => other?.id === item.id) ?? item) };
  };
  /** Round LM-C353: a slide for each finding. */
  const shortSlides = (): Report => shortReportOf(findings!, forSlides(), { sections: sections!, title: title?.trim() || `${name}: what stands out`, soonOnly: many });
  const write = async (kind: "docx" | "pptx" | "short") => {
    if (!report) return;
    setState({ busy: kind });
    try {
      downloadBlob(await (kind === "docx" ? reportDocx(reportIn(report, say), pictureBytes, templates.docx) : reportPptx(reportIn(kind === "short" ? shortSlides() : forSlides(), say), pictureBytes, templates.pptx)), kind === "short" ? `${file} - short.pptx` : `${file}.${kind}`);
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
            <label className="filters-field report-noun"><span className="filters-label">What one case is called</span>
              <input type="text" value={called} placeholder="case" maxLength={40} aria-describedby="report-noun-hint" onChange={(event) => { setCaseName(event.target.value); keepNoun(caseColumn, event.target.value); }} /></label>
            <p className="report-noun-hint" id="report-noun-hint">{noun ? <>The report and its files say <strong>{data.trace_count.toLocaleString("en-US")} {data.trace_count === 1 ? noun.one : noun.many}</strong>, not “{data.trace_count === 1 ? "case" : "cases"}”.</> : "Such as order, patient or ticket: the report and its files say so instead of “case”."}</p>
          </div>
          <label className="filters-field"><span className="filters-label">Your notes (shown under the title)</span>
            <textarea rows={3} value={notes} placeholder="What this is about, what you conclude, what should happen next" onChange={(event) => setNotes(event.target.value)} /></label>
        </div>
        {sections && (
          <fieldset className="report-sections">
            <legend className="filters-label">Include</legend>
            {REPORT_SECTIONS.map(({ id }) => {
              if (id === "usual") return usual.title && <label key={id} title="Checks every case against the way most of them go, and says what the others do instead and since when"><input type="checkbox" checked={usual.wanted} onChange={() => usual.onWanted(!usual.wanted)} /> {say ? say(usual.title) : usual.title}</label>;
              if (id === "groups") return groups.title && <label key={id} title="Puts cases with similar steps and values together, and says what sets each group apart: the groups Clustering shows"><input type="checkbox" checked={groups.wanted} onChange={() => groups.onWanted(!groups.wanted)} /> {say ? say(groups.title) : groups.title}</label>;
              const section = sections.find((item) => item.id === id);
              return section && <label key={id}><input type="checkbox" checked={!isOff(section)} onChange={() => toggle(id)} /> {say ? say(section.title) : section.title}</label>;
            })}
            {differs && report?.sections.some(({ id }) => id === "map") && <label title="The map holds the steps that can be read on a page; tick this to take the Process map as you set it there, with its steps and paths">
              <input type="checkbox" checked={viewMap} onChange={() => setViewMap(!viewMap)} /> Map as set on the Process map view</label>}
          </fieldset>
        )}
        {held && held.ids.length > 0 && onKeepCases && <p className="filters-hint"><strong>{held.ids.length.toLocaleString("en-US")} {held.ids.length === 1 ? "case" : "cases"}</strong> of this log {held.ids.length === 1 ? "is" : "are"} unusual beside {held.against}. <button type="button" className="link-button" disabled={busy} onClick={() => onKeepCases([...held.ids], true, `cases unusual beside ${held.against}`)} title="Filter the log to these cases, on every view">Keep only {held.ids.length === 1 ? "this case" : "these cases"}</button></p>}
        {sections && !remediesPart && onShowRemedies && <p className="filters-hint">What it would bring to do something about it, such as a shorter wait, can close the report: see <button type="button" className="link-button" onClick={onShowRemedies}>What would help</button>.</p>}
        {sections && !own && onShowTables && <p className="filters-hint">A table of your own, such as cases by month and region, can go into the report too: make it in <button type="button" className="link-button" onClick={onShowTables}>Tables</button> and choose “Keep it in the report” there.</p>}
        <div className="query-actions">
          <button type="button" className="btn-open" disabled={unready || Boolean(state?.busy)} onClick={() => void write("docx")} title="A Word document (.docx) with headings, tables and charts, to edit or paste from">{state?.busy === "docx" ? "Writing…" : "Download for Word"}</button>
          <button type="button" className="btn-ghost" disabled={unready || Boolean(state?.busy)} onClick={() => void write("pptx")} title="A presentation (.pptx) with a slide for each part of the report: its tables, lists, charts, titles and the boxes and arrows of the process map can be edited">{state?.busy === "pptx" ? "Writing…" : "Download for PowerPoint"}</button>
          <button type="button" className="btn-ghost" disabled={unready || Boolean(state?.busy)} onClick={() => void write("short")} title="A presentation (.pptx) of a few slides to show: the key figures, the process map, and a slide for each main finding with its sentence as the title and a chart of its figures">{state?.busy === "short" ? "Writing…" : "Short presentation"}</button>
          <button type="button" className="btn-ghost" disabled={unready} onClick={() => report && printReport(reportIn(report, say))} title="Opens the browser's print dialog, which also saves as PDF">Print or save as PDF</button>
          <button type="button" className="btn-ghost" disabled={unready} onClick={() => report && downloadBlob(new Blob([reportHtml(reportIn(report, say))], { type: "text/html;charset=utf-8" }), `${file}.html`)} title="One file that opens in any browser">Download as web page</button>
          {findings && report && !unready && report.sections.length > 0 && <TableExport copy={false} names={{ excel: "Figures for Excel" }} file={`${file} - figures`} label="the figures behind the report, every row of them" cover={(tables) => coverIn(figuresCover(report, tables, findings.workingHours), say)}
            tables={function* () {
              const sheets = yield* reportTableSlices(request, findings, new Set(report.sections.map((section) => section.id)));
              const all = own && !off.has("tables") ? yield* answerSlices(tables, ownTables) : null;
              return [...[...sheets, ...(remedied && remediesPart && !off.has("remedies") ? [...(since?.length ? [sinceSheet(since, sinceTold)] : []), remediesSheet(remedied)] : []), ...asking.flatMap(({ tables: own }) => own)].map((sheet) => sheetIn({ ...sheet, about: sheetWords(sheet) }, say)), ...(all ?? []).flatMap(({ cross }) => cross ? crossSheets(cross, tables.schedule !== null).slice(0, cross.change && !cross.figures ? 2 : 1).map((sheet, at) => ({ ...sheet, name: at ? `Change: ${tableTitle(cross)}` : tableTitle(cross), about: `A table of your own: ${tableTitle(cross)}${at ? ", the change" : ""}` })) : [])];
            }} />}
        </div>
        {usual.waiting && report && <p className="filters-hint" role="status">Checking the cases against {usual.title === "Cases against the model" ? "the model" : "the usual way"}… The report can be downloaded once it is done.</p>}
        {groups.waiting && report && <p className="filters-hint" role="status">Grouping the cases… The report can be downloaded once it is done.</p>}
        {asking.map(({ title: of, error }) => error && <p key={of} className="pnml-error" role="alert">“{of}” is missing: {error}</p>)}
        {state?.error && <p className="pnml-error" role="alert">{state.error}</p>}
        <ReportTemplates templates={templates} onChange={setTemplates} />
      </section>
      {findings?.far && <FarDatesNote far={findings.far} clock={findings.clock} dateOnly={findings.dateOnly} events={data.event_count} onKeep={onKeepPeriod} busy={busy} />}
      {!ready ? <TraceLoadNote load={load} cases={data.trace_count} />
        : !report && <p className="empty-note" role="status">{begun ? "Writing the rest of the report…" : "Writing the report…"}</p>}
      {report && many && <TooManySteps data={data} />}
      {shown && <Paper report={shown} />}
    </>
  );
}
